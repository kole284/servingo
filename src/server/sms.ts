import "server-only";

/** "060 123 4567", "+381 60…" or "0038160…" → "38160…", the international form Infobip expects. */
export function toInternational(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return `381${digits.slice(1)}`;
  return digits;
}

export type SmsStatus = { status: "sent" | "logged" | "failed"; error?: string };

/**
 * Sends through Infobip when INFOBIP_BASE_URL, INFOBIP_API_KEY and INFOBIP_SENDER are set
 * (the base URL is the account's own, e.g. https://xxxxx.api.infobip.com). Without them the SMS is only logged.
 */
export async function sendSms(phone: string, text: string): Promise<SmsStatus> {
  const base = process.env.INFOBIP_BASE_URL;
  const key = process.env.INFOBIP_API_KEY;
  const sender = process.env.INFOBIP_SENDER;
  const to = toInternational(phone);
  if (!base || !key || !sender) {
    console.info(process.env.NODE_ENV === "development" ? `[sms] to ${to}: ${text}` : "[sms] not sent (no Infobip settings)");
    return { status: "logged" };
  }
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/sms/3/messages`, {
      method: "POST",
      headers: { Authorization: `App ${key}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ messages: [{ sender, destinations: [{ to }], content: { text } }] }),
    });
    if (res.ok) return { status: "sent" };
    return { status: "failed", error: `${res.status} ${(await res.text()).slice(0, 500)}` };
  } catch (error) {
    return { status: "failed", error: String(error).slice(0, 500) };
  }
}
