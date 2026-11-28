import { NextResponse } from "next/server";
import { checkConfirmations } from "@/server/bills";
import { safeEqual } from "@/server/signing";

/**
 * Every few minutes: reminds restaurants that missed their 15 minutes and tells Servingo about the ones
 * that still did not answer. Safe to run as often as wanted; each message goes out once.
 * Needs CRON_SECRET as a bearer token, like the daily cleanup.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  return NextResponse.json(await checkConfirmations());
}
