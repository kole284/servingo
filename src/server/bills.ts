import { isConfirmed } from "@/lib/order-status";
import type { BillResolution } from "@/generated/prisma/client";
import "server-only";
import type { BillStatus } from "@/generated/prisma/client";
import { prisma } from "./db";
import {
  notifyBillRejected,
  notifyBillResolved,
  notifyConfirmOverdue,
  notifyConfirmReminder,
  notifyRestaurantsConfirmed,
} from "./notifications";
import { orderWithBills } from "./orders";
import { verify } from "./signing";

/** Minutes after the reminder before Servingo is told to call the restaurant. */
const OVERDUE_AFTER_REMINDER_MS = 10 * 60_000;

/** The restaurant's next step for a bill, or null when it is done. */
export function nextBillStatus(bill: {
  status: BillStatus;
  fulfilment: "delivery" | "pickup";
}): Exclude<BillStatus, "new" | "cancelled" | "rejected"> | null {
  if (bill.status === "new") return "confirmed";
  if (bill.status === "confirmed") return "ready";
  if (bill.status === "ready") return bill.fulfilment === "delivery" ? "delivered" : "picked_up";
  return null;
}

/** A bill for its restaurant, opened from the signed link in the order email. */
export async function getBillForRestaurant(id: string, signature: string | undefined) {
  if (!verify("bill", id, signature)) return null;
  return prisma.bill.findUnique({
    where: { id },
    include: { items: { orderBy: { sortOrder: "asc" } }, order: true },
  });
}

/** Moves a confirmed order's bill one step on; `from` keeps a double click from skipping a step. */
export async function advanceBill(id: string, signature: string, from: BillStatus) {
  const bill = await getBillForRestaurant(id, signature);
  if (!bill || !isConfirmed(bill.order.status) || bill.status !== from) return;
  await moveBill(bill.id, bill.orderId, bill.status, bill.fulfilment);
}

/** Same step for Servingo staff in the admin, without the restaurant's signed link. */
export async function moveBill(id: string, orderId: string, from: BillStatus, fulfilment: "delivery" | "pickup") {
  const next = nextBillStatus({ status: from, fulfilment });
  if (!next) return;
  const moved = await prisma.bill.updateMany({
    where: { id, status: from },
    data: { status: next, ...(next === "confirmed" ? { confirmedAt: new Date() } : {}) },
  });
  if (moved.count === 1 && next === "confirmed") await tellCustomerIfAllConfirmed(orderId);
}

/**
 * Once every restaurant has confirmed (Servingo's own drinks bill needs no confirmation), the customer is told, once.
 * `silent` records it without the email, for when another email already says so; returns whether it happened now.
 */
async function tellCustomerIfAllConfirmed(orderId: string, silent = false) {
  // A rejected bill holds this back until Servingo settles it (another restaurant, or a refund for that part).
  const waiting = await prisma.bill.count({
    where: { orderId, restaurantId: { not: null }, OR: [{ status: "new" }, { status: "rejected", resolvedAt: null }] },
  });
  if (waiting > 0) return false;
  // Nothing to announce when every restaurant part was cancelled.
  const going = await prisma.bill.count({
    where: {
      orderId,
      restaurantId: { not: null },
      OR: [{ status: { in: ["confirmed", "ready", "delivered", "picked_up"] } }, { status: "rejected", resolution: "other_restaurant" }],
    },
  });
  if (going === 0) return false;
  const first = await prisma.order.updateMany({ where: { id: orderId, restaurantsConfirmedAt: null }, data: { restaurantsConfirmedAt: new Date() } });
  if (first.count === 0) return false;
  if (!silent) {
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderWithBills });
    await notifyRestaurantsConfirmed(order);
  }
  return true;
}

/** "Ne mogu da prihvatim": only a bill that is still waiting for confirmation can be turned down. */
export async function rejectBill(id: string, signature: string, rawReason: string) {
  const bill = await getBillForRestaurant(id, signature);
  if (!bill || !isConfirmed(bill.order.status) || bill.status !== "new" || !bill.restaurantId) return;
  const reason = rawReason.trim().slice(0, 500);
  const done = await prisma.bill.updateMany({
    where: { id, status: "new" },
    data: { status: "rejected", rejectedAt: new Date(), rejectReason: reason || null },
  });
  if (done.count === 0) return;
  const order = await prisma.order.findUniqueOrThrow({ where: { id: bill.orderId }, include: orderWithBills });
  const full = order.bills.find((b) => b.id === id);
  if (full?.restaurant) await notifyBillRejected(order, { ...full, restaurant: full.restaurant }, reason);
}

/**
 * Run every few minutes by cron. A bill past its deadline gets a reminder; ten minutes after the reminder,
 * Servingo is told to call. Each step is claimed with updateMany first, so overlapping runs send nothing twice.
 */
export async function checkConfirmations(now = new Date()) {
  const live = { status: "new" as const, restaurantId: { not: null }, order: { status: { in: ["paid" as const, "on_invoice" as const] } } };
  const [dueReminder, dueOverdue] = await Promise.all([
    prisma.bill.findMany({ where: { ...live, confirmBy: { lte: now }, remindedAt: null }, select: { id: true, orderId: true } }),
    prisma.bill.findMany({
      where: { ...live, remindedAt: { lte: new Date(now.getTime() - OVERDUE_AFTER_REMINDER_MS) }, escalatedAt: null },
      select: { id: true, orderId: true },
    }),
  ]);

  const send = async (bills: { id: string; orderId: string }[], field: "remindedAt" | "escalatedAt", notify: typeof notifyConfirmReminder) => {
    let sent = 0;
    for (const { id, orderId } of bills) {
      const claimed = await prisma.bill.updateMany({ where: { id, status: "new", [field]: null }, data: { [field]: now } });
      if (claimed.count === 0) continue;
      const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderWithBills });
      const bill = order.bills.find((b) => b.id === id);
      if (bill?.restaurant) {
        await notify(order, { ...bill, restaurant: bill.restaurant });
        sent++;
      }
    }
    return sent;
  };

  return {
    reminded: await send(dueReminder, "remindedAt", notifyConfirmReminder),
    overdue: await send(dueOverdue, "escalatedAt", notifyConfirmOverdue),
  };
}

/**
 * Servingo settles a bill the restaurant turned down. "restaurant_accepted" puts it back to confirmed;
 * the other two keep it rejected and record what was arranged. Then the customer may get the "all confirmed" email.
 */
export async function resolveRejectedBill(id: string, resolution: BillResolution, rawNote: string, rawReplacement = "") {
  const note = rawNote.trim().slice(0, 500) || null;
  const replacementName = resolution === "other_restaurant" ? rawReplacement.trim().slice(0, 120) || null : null;
  const now = new Date();
  const done = await prisma.bill.updateMany({
    where: { id, status: "rejected", resolvedAt: null },
    data: {
      resolution,
      resolutionNote: note,
      replacementName,
      resolvedAt: now,
      ...(resolution === "restaurant_accepted" ? { status: "confirmed" as const, confirmedAt: now } : {}),
    },
  });
  if (done.count === 0) return;
  const { orderId } = await prisma.bill.findUniqueOrThrow({ where: { id }, select: { orderId: true } });
  if (resolution === "restaurant_accepted") {
    await tellCustomerIfAllConfirmed(orderId);
    return;
  }
  // One email to the customer: what was arranged, and that the order now stands if it does.
  const allConfirmed = await tellCustomerIfAllConfirmed(orderId, true);
  const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderWithBills });
  const bill = order.bills.find((b) => b.id === id);
  if (bill) await notifyBillResolved(order, bill, resolution, allConfirmed);
}
