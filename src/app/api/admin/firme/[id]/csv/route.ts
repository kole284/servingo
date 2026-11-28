import { companyMonth, getCompany } from "@/server/admin-companies";
import { companyCsv, isMonth, monthOf } from "@/server/company-month";

/** One line per bill of the company's month, for the accountant. Admins only (checked in companyMonth). */
export async function GET(request: Request, { params }: RouteContext<"/api/admin/firme/[id]/csv">) {
  const { id } = await params;
  const asked = new URL(request.url).searchParams.get("mesec");
  const month = isMonth(asked) ? asked : monthOf(new Date());
  const [company, { orders }] = await Promise.all([getCompany(id), companyMonth(id, month)]);
  if (!company) return new Response("Not found", { status: 404 });
  return companyCsv(company.name, month, orders);
}
