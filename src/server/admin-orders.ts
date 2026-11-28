import { CONFIRMED_STATUSES, isConfirmed } from "@/lib/order-status";
import "server-only";
import type { Prisma, Unit } from "@/generated/prisma/client";
import { requireAdmin } from "./admin";
import type { BillResolution } from "@/generated/prisma/client";
import { moveBill, resolveRejectedBill } from "./bills";
import { prisma } from "./db";

export type OrderFilter = { date?: string; status?: string };

const isDate = (value: string | undefined): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Status as the customer sees it: an unpaid order past its window counts as cancelled. */
function statusWhere(status: string | undefined): Prisma.OrderWhereInput {
  const now = new Date();
  switch (status) {
    case "pending_payment":
    case "payment_failed":
      return { status, expiresAt: { gt: now } };
    case "cancelled":
      return { OR: [{ status: "cancelled" }, { status: { in: ["pending_payment", "payment_failed"] }, expiresAt: { lte: now } }] };
    case "paid":
    case "on_invoice":
    case "refunded":
      return { status };
    default:
      return {};
  }
}

export async function listOrders(filter: OrderFilter) {
  await requireAdmin();
  return prisma.order.findMany({
    where: { ...statusWhere(filter.status), ...(isDate(filter.date) ? { deliveryDate: new Date(`${filter.date}T00:00:00Z`) } : {}) },
    orderBy: isDate(filter.date) ? [{ slotHour: "asc" }, { createdAt: "asc" }] : { createdAt: "desc" },
    take: 200,
    include: {
      bills: {
        select: { id: true, sellerName: true, status: true, fulfilment: true },
        orderBy: [{ createdAt: "asc" }, { restaurantId: { sort: "asc", nulls: "last" } }],
      },
    },
  });
}

export async function getOrderForAdmin(code: string) {
  await requireAdmin();
  return prisma.order.findUnique({
    where: { publicCode: code },
    include: {
      bills: {
        orderBy: [{ createdAt: "asc" }, { restaurantId: { sort: "asc", nulls: "last" } }],
        include: { items: { orderBy: { sortOrder: "asc" } }, restaurant: { select: { pickupAddress: true, city: true, phone: true } } },
      },
      payments: { orderBy: { createdAt: "asc" } },
      notifications: { orderBy: { createdAt: "asc" } },
    },
  });
}

/** Moves a paid order's bill one step on, like the restaurant's own link does. */
export async function advanceBillAsAdmin(billId: string, from: Prisma.BillGetPayload<object>["status"]) {
  await requireAdmin();
  const bill = await prisma.bill.findUnique({ where: { id: billId }, include: { order: { select: { status: true } } } });
  if (!bill || !isConfirmed(bill.order.status) || bill.status !== from) return;
  await moveBill(bill.id, bill.orderId, bill.status, bill.fulfilment);
}

/**
 * Drinks Servingo has to buy for one delivery day: totals per drink, and which bill each goes on.
 * Only paid orders count.
 */
export async function drinksForDay(date: string) {
  await requireAdmin();
  if (!isDate(date)) return { totals: [], bills: [] };
  const bills = await prisma.bill.findMany({
    where: { hasDrinks: true, status: { not: "cancelled" }, order: { status: { in: [...CONFIRMED_STATUSES] }, deliveryDate: new Date(`${date}T00:00:00Z`) } },
    orderBy: [{ order: { slotHour: "asc" } }, { createdAt: "asc" }],
    include: {
      items: { where: { isDrink: true }, orderBy: { sortOrder: "asc" } },
      order: { select: { publicCode: true, slotHour: true, address: true, city: true, customerName: true, phone: true } },
      restaurant: { select: { pickupAddress: true, city: true } },
    },
  });

  const totals = new Map<string, { name: string; unitNote: string | null; unit: Unit; tenths: number }>();
  for (const item of bills.flatMap((bill) => bill.items)) {
    const key = item.menuItemId ?? `${item.name}|${item.unitNote}`;
    const total = totals.get(key) ?? { name: item.name, unitNote: item.unitNote, unit: item.unit, tenths: 0 };
    total.tenths += item.quantityTenths;
    totals.set(key, total);
  }
  return { totals: [...totals.values()].sort((a, b) => a.name.localeCompare(b.name, "sr")), bills };
}

/**
 * Bills Servingo has to watch: still waiting for the restaurant's confirmation, or turned down by it
 * for a delivery day that has not passed. Oldest deadline first.
 */
export async function listBillsToWatch() {
  await requireAdmin();
  const today = new Date(new Date().toISOString().slice(0, 10));
  return prisma.bill.findMany({
    where: {
      restaurantId: { not: null },
      order: { status: { in: [...CONFIRMED_STATUSES] }, deliveryDate: { gte: today } },
      OR: [{ status: "new" }, { status: "rejected", resolvedAt: null }],
    },
    orderBy: [{ status: "asc" }, { confirmBy: "asc" }],
    select: {
      id: true,
      status: true,
      sellerName: true,
      confirmBy: true,
      remindedAt: true,
      escalatedAt: true,
      rejectReason: true,
      restaurant: { select: { phone: true } },
      order: { select: { publicCode: true, deliveryDate: true, slotHour: true, customerName: true, phone: true } },
    },
  });
}

const RESOLUTIONS: BillResolution[] = ["restaurant_accepted", "other_restaurant", "refunded"];

/** Admin's answer to a rejected bill; another restaurant needs its name, which the customer is told. */
export async function resolveBillAsAdmin(
  billId: string,
  resolution: string,
  note: string,
  replacement: string,
): Promise<{ ok: boolean; error?: string }> {
  await requireAdmin();
  if (!RESOLUTIONS.includes(resolution as BillResolution)) return { ok: false, error: "Izaberi kako je rešeno." };
  if (resolution === "other_restaurant" && !replacement.trim()) return { ok: false, error: "Upiši naziv restorana koji preuzima; kupac ga vidi." };
  await resolveRejectedBill(billId, resolution as BillResolution, note, replacement);
  return { ok: true };
}
