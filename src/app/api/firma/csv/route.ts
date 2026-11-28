import { getManager } from "@/server/company-manager";
import { companyCsv, companyMonthData, isMonth, monthOf } from "@/server/company-month";

/** The month's orders as CSV for the company's own manager; nobody else gets anything. */
export async function GET(request: Request) {
  const manager = await getManager();
  if (!manager) return new Response("Forbidden", { status: 403 });
  const asked = new URL(request.url).searchParams.get("mesec");
  const month = isMonth(asked) ? asked : monthOf(new Date());
  const { orders } = await companyMonthData(manager.company.id, month);
  return companyCsv(manager.company.name, month, orders);
}
