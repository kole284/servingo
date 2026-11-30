"use server";

import { revalidatePath } from "next/cache";
import { addMember, getManager, removeMember, setMonthlyLimit } from "@/server/company-manager";

const refresh = () => revalidatePath("/[lang]/nalog/firma", "page");

export type LimitState = { ok: boolean } | null;

export async function saveLimit(_: LimitState, form: FormData): Promise<LimitState> {
  const manager = await getManager();
  if (!manager) return { ok: false };
  const raw = String(form.get("limit") ?? "").replace(/[\s.]/g, "");
  const limit = raw === "" ? null : Number(raw);
  if (limit !== null && !(Number.isInteger(limit) && limit > 0 && limit < 100_000_000)) return { ok: false };
  await setMonthlyLimit(manager, limit);
  refresh();
  return { ok: true };
}

export type MemberState = { ok: boolean; at?: number } | null;

export async function addMemberAction(_: MemberState, form: FormData): Promise<MemberState> {
  const manager = await getManager();
  if (!manager) return { ok: false };
  const result = await addMember(manager, String(form.get("email") ?? ""));
  if (result.ok) refresh();
  // `at` lets the form clear itself after each successful add.
  return { ok: result.ok, at: Date.now() };
}

/** Puts back someone who signed in before but is no longer on the list. */
export async function restoreMemberAction(email: string) {
  const manager = await getManager();
  if (!manager) return;
  await addMember(manager, email);
  refresh();
}

export async function removeMemberAction(email: string) {
  const manager = await getManager();
  if (!manager) return;
  await removeMember(manager, email);
  refresh();
}
