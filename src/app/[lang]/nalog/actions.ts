"use server";

import { revalidatePath } from "next/cache";
import { parseLocale } from "@/i18n/config";
import {
  checkCompanyCode,
  companiesFor,
  findCompany,
  getEmployee,
  saveEmployeeProfile,
  sendCompanyCode,
  signOutEmployee,
} from "@/server/company";

export type SignInStart =
  | { ok: true; companyId: string; email: string }
  | { ok: false; reason: "company_email" | "company_invalid" | "company_ambiguous" | "code_limit" };

/**
 * First step of signing in: finds the employee's company and mails a code.
 * An email at more than one company also needs that company's code.
 */
export async function startSignIn(rawEmail: string, companyCode: string, lang: string): Promise<SignInStart> {
  const email = String(rawEmail ?? "").trim().toLowerCase();
  let company: { id: string; name: string };
  if (String(companyCode ?? "").trim()) {
    const found = await findCompany(companyCode, email);
    if (!found.ok) return found;
    company = found.company;
  } else {
    const companies = await companiesFor(email);
    if (companies.length === 0) return { ok: false, reason: "company_email" };
    if (companies.length > 1) return { ok: false, reason: "company_ambiguous" };
    company = companies[0];
  }
  const sent = await sendCompanyCode(company, email, parseLocale(lang));
  return sent.sent ? { ok: true, companyId: company.id, email } : { ok: false, reason: sent.reason };
}

export type SignInFinish = { ok: true } | { ok: false; reason: "code_wrong" | "code_expired" };

/** Second step: the mailed code signs this browser in for 30 days. */
export async function finishSignIn(companyId: string, email: string, code: string): Promise<SignInFinish> {
  const result = await checkCompanyCode(String(companyId ?? ""), String(email ?? ""), String(code ?? ""));
  if (result.ok) revalidatePath("/[lang]/nalog", "page");
  return result;
}

export async function signOut() {
  await signOutEmployee();
  revalidatePath("/[lang]/nalog", "page");
}

export type ProfileState = { saved: boolean } | null;

const field = (form: FormData, name: string, max: number) => {
  const value = form.get(name);
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
};

/** Saves the details checkout fills in for this employee. */
export async function saveProfile(_: ProfileState, form: FormData): Promise<ProfileState> {
  const employee = await getEmployee();
  if (!employee) return { saved: false };
  await saveEmployeeProfile(employee, {
    name: field(form, "ime", 120),
    phone: field(form, "telefon", 40),
    address: field(form, "adresa", 300),
    city: field(form, "grad", 80),
  });
  return { saved: true };
}
