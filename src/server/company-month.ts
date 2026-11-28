import "server-only";
import { billCounts } from "@/lib/bill-counts";
import { prisma } from "./db";

/** "2026-11" for a moment, by the Belgrade calendar (an order at 00:30 on 1 December counts for December). */
const MONTH = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit" });
export const monthOf = (date: Date) => MONTH.format(date).slice(0, 7);
export const isMonth = (value: string | undefined | null): value is string => !!value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/** A UTC range safely around a Belgrade month; rows are then filtered by monthOf. */
export function monthRange(month: string) {
  const [year, m] = month.split("-").map(Number);
  return { gte: new Date(Date.UTC(year, m - 1, 1) - 86_400_000), lt: new Date(Date.UTC(year, m, 1) + 86_400_000) };
}

/** The month before or after, e.g. shift("2026-01", -1) → "2025-12". */
export function shiftMonth(month: string, by: number) {
  const [year, m] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, m - 1 + by, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * A company's orders on invoice in a month, by the Belgrade date they were placed, with the sums to charge.
 * No access check: callers are the admin (requireAdmin) and the company's own manager.
 */
export async function companyMonthData(companyId: string, month: string) {
  const orders = (
    await prisma.order.findMany({
      where: { companyId, status: "on_invoice", createdAt: monthRange(month) },
      orderBy: { createdAt: "asc" },
      include: {
        bills: {
          select: { subtotalRsd: true, deliveryFeeRsd: true, platformFeeRsd: true, totalRsd: true, sellerName: true, status: true, resolution: true },
        },
      },
    })
  )
    .filter((order) => monthOf(order.createdAt) === month)
    // A part the restaurant turned down is charged only if another restaurant made it; the order total follows.
    .map((order) => {
      const bills = order.bills.filter(billCounts);
      return { ...order, bills, totalRsd: bills.reduce((sum, bill) => sum + bill.totalRsd, 0) };
    })
    .filter((order) => order.bills.length > 0);

  const sum = (pick: (bill: (typeof orders)[number]["bills"][number]) => number) =>
    orders.reduce((total, order) => total + order.bills.reduce((s, bill) => s + pick(bill), 0), 0);
  const totals = {
    subtotalRsd: sum((bill) => bill.subtotalRsd),
    deliveryRsd: sum((bill) => bill.deliveryFeeRsd),
    feeRsd: sum((bill) => bill.platformFeeRsd),
    totalRsd: orders.reduce((total, order) => total + order.totalRsd, 0),
  };
  const byEmployee = new Map<string, { email: string; name: string; orders: number; totalRsd: number }>();
  for (const order of orders) {
    const email = order.email.toLowerCase();
    const entry = byEmployee.get(email) ?? { email, name: order.customerName, orders: 0, totalRsd: 0 };
    entry.orders += 1;
    entry.totalRsd += order.totalRsd;
    byEmployee.set(email, entry);
  }
  return { orders, totals, byEmployee: [...byEmployee.values()].sort((a, b) => b.totalRsd - a.totalRsd) };
}

/** What one employee already ordered on the invoice this month, for the company's monthly limit. */
export async function spentThisMonth(companyId: string, email: string, now = new Date()) {
  const month = monthOf(now);
  const orders = await prisma.order.findMany({
    where: { companyId, status: "on_invoice", email: { equals: email, mode: "insensitive" }, createdAt: monthRange(month) },
    select: { createdAt: true, bills: { select: { totalRsd: true, status: true, resolution: true } } },
  });
  return orders
    .filter((order) => monthOf(order.createdAt) === month)
    .flatMap((order) => order.bills.filter(billCounts))
    .reduce((total, bill) => total + bill.totalRsd, 0);
}

/** Quotes a value for CSV; leading = + - @ are escaped so a spreadsheet never runs it as a formula. */
const cell = (value: string | number) => {
  const text = String(value);
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** One line per bill of the company's month, for the accountant. */
export function companyCsv(companyName: string, month: string, orders: Awaited<ReturnType<typeof companyMonthData>>["orders"]) {
  const rows = [
    ["Porudžbina", "Datum", "Termin", "Zaposleni", "Email", "Prodavac", "Jela i pića", "Dostava", "Usluga platforme", "Ukupno računa"],
    ...orders.flatMap((order) =>
      order.bills.map((bill) => [
        order.publicCode,
        order.createdAt.toISOString().slice(0, 10),
        `${order.deliveryDate.toISOString().slice(0, 10)} ${order.slotHour}:00`,
        order.customerName,
        order.email,
        bill.sellerName,
        bill.subtotalRsd,
        bill.deliveryFeeRsd,
        bill.platformFeeRsd,
        bill.subtotalRsd + bill.deliveryFeeRsd + bill.platformFeeRsd,
      ]),
    ),
  ];
  // BOM so Excel opens the Serbian letters correctly; semicolons for Serbian-locale Excel.
  const body = "﻿" + rows.map((row) => row.map(cell).join(";")).join("\r\n");
  const file = `${companyName.replace(/[^\p{L}\p{N}]+/gu, "-")}-${month}.csv`;
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="firma-${month}.csv"; filename*=UTF-8''${encodeURIComponent(file)}`,
      "Cache-Control": "no-store",
    },
  });
}
