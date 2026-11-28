"use server";

import { refresh } from "next/cache";
import type { BillStatus } from "@/generated/prisma/client";
import { advanceBillAsAdmin, resolveBillAsAdmin } from "@/server/admin-orders";

export async function advanceBill(billId: string, from: BillStatus) {
  await advanceBillAsAdmin(billId, from);
  refresh();
}

export type ResolveState = { ok: boolean; error?: string } | null;

export async function resolveBill(billId: string, _: ResolveState, form: FormData): Promise<ResolveState> {
  const result = await resolveBillAsAdmin(
    billId,
    String(form.get("resenje") ?? ""),
    String(form.get("napomena") ?? ""),
    String(form.get("zamena") ?? ""),
  );
  if (result.ok) refresh();
  return result;
}
