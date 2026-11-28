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
      company: { id: string; name: string; pib: string; mb: string; address: string; billingEmail: string };
      feePercent: number;
    }
  | { ok: false; reason: "company_invalid" | "company_email" };

/** The part after @, in lower case: "Ana@Firma.RS" → "firma.rs". */
const domainOf = (email: string) => email.trim().toLowerCase().split("@")[1] ?? "";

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
  const allowed = company.members.length > 0 || (!!company.emailDomain && domainOf(email) === company.emailDomain);
  if (!email || !allowed) return { ok: false, reason: "company_email" };
  const { id, name, pib, mb, address, billingEmail } = company;
  return { ok: true, company: { id, name, pib, mb, address, billingEmail }, feePercent: company.feePercent ?? settings.companyFeePercent };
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

/** Whether this browser already proved, within 30 days, that it can read this employee's email. */
export async function isTrusted(companyId: string, rawEmail: string) {
  const value = (await cookies()).get(TRUST_COOKIE)?.value;
  if (!value) return false;
  const [payload, signature] = value.split(".");
  if (!payload || !verify("company-trust", payload, signature)) return false;
  const [id, email, expires] = Buffer.from(payload, "base64url").toString().split("\n");
  return id === companyId && email === normalizeEmail(rawEmail) && Number(expires) > Date.now();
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
  await trustDevice(companyId, email);
  return { ok: true };
}
