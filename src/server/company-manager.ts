import "server-only";
import { getEmployee, type Employee } from "./company";
import { companyMonthData } from "./company-month";
import { prisma } from "./db";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The signed-in employee if they manage their company, else null. Every manager action starts here. */
export async function getManager(): Promise<Employee | null> {
  const employee = await getEmployee();
  return employee?.isManager ? employee : null;
}

/** Everything the company's panel shows for a month: spending per employee, the people, the limit and invoices. */
export async function managerOverview(manager: Employee, month: string) {
  const companyId = manager.company.id;
  const [data, company, members, employees, invoices] = await Promise.all([
    companyMonthData(companyId, month),
    prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { emailDomain: true, monthlyLimitRsd: true, managerEmails: true } }),
    prisma.companyMember.findMany({ where: { companyId }, select: { email: true } }),
    prisma.companyEmployee.findMany({ where: { companyId }, select: { email: true, name: true, lastSignInAt: true } }),
    prisma.companyInvoice.findMany({
      where: { companyId },
      orderBy: { month: "desc" },
      select: { number: true, month: true, totalRsd: true, issuedAt: true, paidAt: true },
    }),
  ]);

  // One row per person: on the admin's list, signed in through the email domain, or a manager.
  const people = new Map<string, { email: string; name: string | null; onList: boolean; manager: boolean; lastSignInAt: Date | null }>();
  const person = (email: string) =>
    people.get(email) ??
    people.set(email, { email, name: null, onList: false, manager: company.managerEmails.includes(email), lastSignInAt: null }).get(email)!;
  for (const email of company.managerEmails) person(email);
  for (const member of members) person(member.email).onList = true;
  for (const employee of employees) Object.assign(person(employee.email), { name: employee.name, lastSignInAt: employee.lastSignInAt });

  return {
    ...data,
    emailDomain: company.emailDomain,
    monthlyLimitRsd: company.monthlyLimitRsd,
    people: [...people.values()].sort((a, b) => a.email.localeCompare(b.email)),
    invoices,
  };
}

export type MemberChange = { ok: true } | { ok: false; reason: "email_invalid" };

export async function addMember(manager: Employee, raw: string): Promise<MemberChange> {
  const email = raw.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 200) return { ok: false, reason: "email_invalid" };
  await prisma.companyMember.upsert({
    where: { companyId_email: { companyId: manager.company.id, email } },
    create: { companyId: manager.company.id, email },
    update: {},
  });
  return { ok: true };
}

/**
 * Takes an email off the company's list; they are signed out at once, since every page checks the list.
 * Someone on the company's email domain can still order: only Servingo can change the domain.
 */
export async function removeMember(manager: Employee, raw: string) {
  await prisma.companyMember.deleteMany({ where: { companyId: manager.company.id, email: raw.trim().toLowerCase() } });
}

export async function setMonthlyLimit(manager: Employee, limitRsd: number | null) {
  await prisma.company.update({ where: { id: manager.company.id }, data: { monthlyLimitRsd: limitRsd } });
}
