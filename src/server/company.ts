import "server-only";
import { randomInt } from "node:crypto";
import { cookies } from "next/headers";
import { fill, type Locale } from "@/i18n/config";
import { dictionaryFor } from "@/i18n/server";
import { prisma } from "./db";
import { sendMail } from "./mail";
import { normalizeCode } from "./promo";
import { sign, safeEqual, verify } from "./signing";

export type CompanyCheck =
  | {
      ok: true;
      company: { id: string; name: string; pib: string; mb: string; address: string; billingEmail: string; monthlyLimitRsd: number | null };
      feePercent: number;
    }
  | { ok: false; reason: "company_invalid" | "company_email" };

/** The part after @, in lower case: "Ana@Firma.RS" → "firma.rs". */
const domainOf = (email: string) => email.trim().toLowerCase().split("@")[1] ?? "";

/** A manager, on the member list (already filtered to this email) or on the company's email domain. */
const mayOrder = (company: { emailDomain: string | null; managerEmails: string[]; members: unknown[] }, email: string) =>
  company.managerEmails.includes(email) ||
  company.members.length > 0 ||
  (!!company.emailDomain && domainOf(email) === company.emailDomain);

/**
 * Whether this employee may order on the company's invoice: the company's code, and an email that is
 * on its member list or on its email domain. There are no passwords, so the code alone is never enough.
 */
export async function findCompany(rawCode: string | undefined, rawEmail: string | undefined): Promise<CompanyCheck> {
  const code = normalizeCode(rawCode);
  const email = (rawEmail ?? "").trim().toLowerCase();
  if (!code) return { ok: false, reason: "company_invalid" };
  const [company, settings] = await Promise.all([
    prisma.company.findUnique({
      where: { orderCode: code },
      include: { members: { where: { email }, select: { id: true } } },
    }),
    prisma.settings.findUniqueOrThrow({ where: { id: 1 }, select: { companyFeePercent: true } }),
  ]);
  if (!company || !company.isActive) return { ok: false, reason: "company_invalid" };
  if (!email || !mayOrder(company, email)) return { ok: false, reason: "company_email" };
  const { id, name, pib, mb, address, billingEmail, monthlyLimitRsd } = company;
  return { ok: true, company: { id, name, pib, mb, address, billingEmail, monthlyLimitRsd }, feePercent: company.feePercent ?? settings.companyFeePercent };
}

// ── Email check ────────────────────────────────────────────────────────────────
// Knowing a colleague's email is not proof of being them, so the first invoice order on a device
// needs a code mailed to that address. After it, a signed cookie trusts this device for 30 days.

const TRUST_COOKIE = "srv_firma";
const TRUST_DAYS = 30;
const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
/** Codes one email may ask for per hour, so the form cannot be used to flood someone's inbox. */
const MAX_CODES_PER_HOUR = 5;
/** A second "Check" within this time does not mail another code. */
const RESEND_AFTER_MS = 60_000;

const normalizeEmail = (email: string) => email.trim().toLowerCase();
const codeHash = (companyId: string, email: string, code: string) => sign("company-code", `${companyId}:${email}:${code}`);

/** The company and email this browser proved within 30 days, or null. */
async function readTrust() {
  const value = (await cookies()).get(TRUST_COOKIE)?.value;
  if (!value) return null;
  const [payload, signature] = value.split(".");
  if (!payload || !verify("company-trust", payload, signature)) return null;
  const [companyId, email, expires] = Buffer.from(payload, "base64url").toString().split("\n");
  return companyId && email && Number(expires) > Date.now() ? { companyId, email } : null;
}

/** Whether this browser already proved, within 30 days, that it can read this employee's email. */
export async function isTrusted(companyId: string, rawEmail: string) {
  const trust = await readTrust();
  return !!trust && trust.companyId === companyId && trust.email === normalizeEmail(rawEmail);
}

async function trustDevice(companyId: string, email: string) {
  const expires = Date.now() + TRUST_DAYS * 24 * 60 * 60 * 1000;
  const payload = Buffer.from([companyId, email, expires].join("\n")).toString("base64url");
  (await cookies()).set(TRUST_COOKIE, `${payload}.${sign("company-trust", payload)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(expires),
  });
}

export type CodeSent = { sent: true } | { sent: false; reason: "code_limit" };

/** Mails a 6-digit code, unless one went out a moment ago or this email asked too often. */
export async function sendCompanyCode(company: { id: string; name: string }, rawEmail: string, locale: Locale): Promise<CodeSent> {
  const email = normalizeEmail(rawEmail);
  const recent = await prisma.companyEmailCode.findMany({
    where: { companyId: company.id, email, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (recent[0] && Date.now() - recent[0].createdAt.getTime() < RESEND_AFTER_MS) return { sent: true };
  if (recent.length >= MAX_CODES_PER_HOUR) return { sent: false, reason: "code_limit" };

  const code = String(randomInt(1_000_000)).padStart(6, "0");
  await prisma.companyEmailCode.create({
    data: { companyId: company.id, email, codeHash: codeHash(company.id, email, code), expiresAt: new Date(Date.now() + CODE_MINUTES * 60 * 1000) },
  });
  const t = dictionaryFor(locale).checkout;
  await sendMail({
    to: email,
    subject: fill(t.companyMailSubject, { code }),
    text: fill(t.companyMailText, { code, company: company.name, minutes: String(CODE_MINUTES) }),
  });
  return { sent: true };
}

export type CodeCheck = { ok: true } | { ok: false; reason: "code_wrong" | "code_expired" };

/** Checks the newest code for this email; a right one trusts this browser for 30 days. */
export async function checkCompanyCode(companyId: string, rawEmail: string, rawCode: string): Promise<CodeCheck> {
  const email = normalizeEmail(rawEmail);
  const code = rawCode.replace(/\D/g, "");
  const latest = await prisma.companyEmailCode.findFirst({
    where: { companyId, email, usedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!latest || latest.expiresAt < new Date() || latest.attempts >= MAX_ATTEMPTS) return { ok: false, reason: "code_expired" };
  if (!safeEqual(latest.codeHash, codeHash(companyId, email, code))) {
    await prisma.companyEmailCode.update({ where: { id: latest.id }, data: { attempts: { increment: 1 } } });
    return { ok: false, reason: latest.attempts + 1 >= MAX_ATTEMPTS ? "code_expired" : "code_wrong" };
  }
  // Only one request can use the code, even if two arrive at once.
  const used = await prisma.companyEmailCode.updateMany({ where: { id: latest.id, usedAt: null }, data: { usedAt: new Date() } });
  if (used.count === 0) return { ok: false, reason: "code_expired" };
  await prisma.companyEmployee.upsert({
    where: { companyId_email: { companyId, email } },
    create: { companyId, email },
    update: { lastSignInAt: new Date() },
  });
  await trustDevice(companyId, email);
  return { ok: true };
}

// ── Employee account ───────────────────────────────────────────────────────────
// The trust cookie doubles as the employee's sign-in: no passwords, a mailed code every 30 days.

export type Employee = {
  email: string;
  /** Sees the company's panel at /nalog/firma. */
  isManager: boolean;
  company: { id: string; name: string; orderCode: string; feePercent: number };
  profile: { name: string | null; phone: string | null; address: string | null; city: string | null };
};

/** The signed-in employee, if the company is still active and still lets this email order. */
export async function getEmployee(): Promise<Employee | null> {
  const trust = await readTrust();
  if (!trust) return null;
  const [company, settings, profile] = await Promise.all([
    prisma.company.findUnique({
      where: { id: trust.companyId },
      include: { members: { where: { email: trust.email }, select: { id: true } } },
    }),
    prisma.settings.findUniqueOrThrow({ where: { id: 1 }, select: { companyFeePercent: true } }),
    prisma.companyEmployee.findUnique({
      where: { companyId_email: { companyId: trust.companyId, email: trust.email } },
      select: { name: true, phone: true, address: true, city: true },
    }),
  ]);
  if (!company || !company.isActive || !mayOrder(company, trust.email)) return null;
  return {
    email: trust.email,
    isManager: company.managerEmails.includes(trust.email),
    company: { id: company.id, name: company.name, orderCode: company.orderCode, feePercent: company.feePercent ?? settings.companyFeePercent },
    profile: profile ?? { name: null, phone: null, address: null, city: null },
  };
}

export async function signOutEmployee() {
  (await cookies()).delete(TRUST_COOKIE);
}

/** Active companies this email may order for: by the member list or by the email's domain. */
export async function companiesFor(rawEmail: string) {
  const email = normalizeEmail(rawEmail);
  if (!email.includes("@")) return [];
  return prisma.company.findMany({
    where: { isActive: true, OR: [{ managerEmails: { has: email } }, { members: { some: { email } } }, { emailDomain: domainOf(email) }] },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function saveEmployeeProfile(employee: Employee, profile: Employee["profile"]) {
  await prisma.companyEmployee.upsert({
    where: { companyId_email: { companyId: employee.company.id, email: employee.email } },
    create: { companyId: employee.company.id, email: employee.email, ...profile },
    update: profile,
  });
}

/** The employee's own orders on the company's invoice, newest first. */
export function employeeOrders(employee: Employee) {
  return prisma.order.findMany({
    where: { companyId: employee.company.id, email: { equals: employee.email, mode: "insensitive" } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { publicCode: true, accessToken: true, locale: true, deliveryDate: true, slotHour: true, totalRsd: true, status: true, expiresAt: true },
  });
}
