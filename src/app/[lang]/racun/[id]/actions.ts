"use server";

import { refresh } from "next/cache";
import type { BillStatus } from "@/generated/prisma/client";
import { advanceBill, rejectBill } from "@/server/bills";

export async function advance(id: string, signature: string, from: BillStatus) {
  await advanceBill(id, signature, from);
  refresh();
}

export async function reject(id: string, signature: string, form: FormData) {
  await rejectBill(id, signature, String(form.get("razlog") ?? ""));
  refresh();
}
