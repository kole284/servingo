import "server-only";
import { fill, parseLocale, type Locale } from "@/i18n/config";
import { dictionaryFor } from "@/i18n/server";
import { formatDate, slotLabel } from "@/lib/booking";
import { formatPrice, formatQuantity } from "@/lib/menu";
import { prisma } from "./db";
import { confirmDeadline, parseHours } from "@/lib/opening-hours";
import { sendMail, type Mail } from "./mail";
import { sendSms } from "./sms";
import type { OrderWithBills } from "./orders";
import { sign } from "./signing";

/** Absolute site address for links in emails. */
export function siteUrl() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, "");
  if (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}

export const orderStatusUrl = (order: { publicCode: string; accessToken: string; locale: string }) =>
  `/${parseLocale(order.locale)}/porudzbina/${order.publicCode}?t=${order.accessToken}`;

/** The restaurant's link for one bill; restaurants work in Serbian. */
export const billUrl = (billId: string) => `/sr/racun/${billId}?sig=${sign("bill", billId)}`;

type Bill = OrderWithBills["bills"][number];

const slotText = (order: OrderWithBills, locale: Locale) =>
  `${formatDate(order.deliveryDate.toISOString().slice(0, 10), locale)}, ${slotLabel(order.slotHour)}`;

const itemLines = (bill: Bill, locale: Locale, items = bill.items) => {
  const t = dictionaryFor(locale);
  return items
    .map((item) => {
      const quantity = formatQuantity(item, item.quantityTenths / 10, locale, t);
      return `• ${item.name}: ${quantity} = ${formatPrice(item.lineTotalRsd, locale, t)}`;
    })
    .join("\n");
};

const fullAddress = (address: string | null | undefined, city: string | null | undefined) =>
  [address, city].filter(Boolean).join(", ");

function customerMail(order: OrderWithBills): Mail {
  const locale = parseLocale(order.locale);
  const t = dictionaryFor(locale);
  const price = (amount: number) => formatPrice(amount, locale, t);

  const bills = order.bills.map((bill) => {
    const where =
      bill.fulfilment === "delivery"
        ? fill(t.email.deliveryTo, { address: fullAddress(order.address, order.city) })
        : bill.restaurant
          ? fill(t.email.pickupAt, { address: fullAddress(bill.restaurant.pickupAddress, bill.restaurant.city) })
          : t.email.pickupServingo;
    const feeLabel = bill.fulfilment === "delivery" ? t.email.deliveryFee : bill.restaurant ? t.email.pickupFee : t.email.arrangedFee;
    const amounts = [
      `${t.cart.subtotal}: ${price(bill.subtotalRsd)}`,
      ...(bill.discountRsd > 0 && order.promoCode
        ? [`${fill(t.cart.discount, { percent: String(order.discountPercent), code: order.promoCode })}: −${price(bill.discountRsd)}`]
        : []),
      `${feeLabel}: ${price(bill.deliveryFeeRsd)}`,
      // Servingo's drinks bill has no platform fee.
      ...(bill.platformFeeRsd > 0 ? [`${t.cart.platform}: ${price(bill.platformFeeRsd)}`] : []),
      `${t.cart.billTotal}: ${price(bill.totalRsd)}`,
    ];
    return [
      (bill.restaurant ? bill.sellerName : t.cart.drinksBill).toUpperCase(),
      itemLines(bill, locale),
      where,
      amounts.join("\n"),
    ].join("\n");
  });

  return {
    to: order.email,
    subject: fill(t.email.subject, { code: order.publicCode }),
    text: [
      fill(t.email.greeting, { name: order.customerName }),
      fill(order.company ? t.email.introInvoice : t.email.intro, { code: order.publicCode }),
      fill(t.email.slot, { slot: slotText(order, locale) }),
      ...(order.promoCode ? [fill(t.email.promoUsed, { code: order.promoCode, percent: String(order.discountPercent) })] : []),
      ...bills,
      [
        order.company
          ? fill(t.email.totalInvoice, { company: order.company.name, amount: price(order.totalRsd) })
          : fill(t.email.total, { amount: price(order.totalRsd) }),
        // The normal price next to what was paid, so the customer sees what the code saved.
        ...(order.originalTotalRsd && order.originalTotalRsd !== order.totalRsd
          ? [fill(t.email.withoutCode, { amount: price(order.originalTotalRsd) })]
          : []),
      ].join("\n"),
      fill(t.email.status, { link: siteUrl() + orderStatusUrl(order) }),
      t.email.thanks,
    ].join("\n\n"),
  };
}

// Restaurants and Servingo staff get Serbian emails.
const sr = dictionaryFor("sr");
const priceSr = (amount: number) => formatPrice(amount, "sr", sr);

function buyerText(order: OrderWithBills) {
  const company = order.buyerType === "pravno" ? `\nFirma: ${order.companyName}, PIB ${order.pib}, MB ${order.mb}` : "";
  return `Kupac: ${order.customerName}, ${order.phone}, ${order.email}${company}`;
}

const fulfilmentText = (order: OrderWithBills, bill: Bill) =>
  bill.fulfilment === "delivery"
    ? `Dostava na adresu: ${fullAddress(order.address, order.city)}`
    : bill.restaurant
      ? "Lično preuzimanje u restoranu"
      : "Isporuka po dogovoru: javi se kupcu i dogovori adresu";

function restaurantMail(order: OrderWithBills, bill: Bill & { restaurant: NonNullable<Bill["restaurant"]> }): Mail {
  return {
    to: bill.restaurant.orderEmail,
    subject: `Nova porudžbina ${order.publicCode}, ${slotText(order, "sr")}`,
    text: [
      order.company
        ? `Stigla je nova potvrđena porudžbina ${order.publicCode} za ${bill.sellerName} (firma ${order.company.name}, plaća Servingo-u na mesečnu fakturu).`
        : `Stigla je nova plaćena porudžbina ${order.publicCode} za ${bill.sellerName}.`,
      `Termin: ${slotText(order, "sr")}\n${fulfilmentText(order, bill)}`,
      buyerText(order),
      itemLines(bill, "sr"),
      [
        `Jela i pića: ${priceSr(bill.subtotalRsd)}`,
        ...(bill.discountRsd > 0 ? [`Popust promo koda ${order.promoCode ?? ""}: −${priceSr(bill.discountRsd)}`] : []),
        `Dostava: ${priceSr(bill.deliveryFeeRsd)}`,
        `Ukupno za račun: ${priceSr(bill.totalRsd)}`,
      ].join("\n"),
      bill.confirmBy
        ? `Potvrdi porudžbinu najkasnije do ${deadlineText(bill.confirmBy)} (15 minuta radnog vremena), ili javi da ne možeš da je prihvatiš: ${siteUrl()}${billUrl(bill.id)}`
        : `Potvrdi porudžbinu i javi kad je spremna: ${siteUrl()}${billUrl(bill.id)}`,
    ].join("\n\n"),
  };
}

/** "Sreda, 2. decembar u 08:10", in Belgrade time. */
const DEADLINE = new Intl.DateTimeFormat("sr-Latn", {
  timeZone: "Europe/Belgrade",
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});
const deadlineText = (at: Date) => DEADLINE.format(at);

function servingoDrinksMail(order: OrderWithBills, to: string, bills: Bill[]): Mail {
  return {
    to,
    subject: `Pića za porudžbinu ${order.publicCode}, ${slotText(order, "sr")}`,
    text: [
      `Porudžbina ${order.publicCode} je ${order.company ? `potvrđena (firma ${order.company.name}, na fakturu)` : "plaćena"} i ima pića koja nabavlja Servingo.`,
      `Termin: ${slotText(order, "sr")}`,
      // Orders from before drinks got their own bill may still list drinks on a restaurant's bill.
      ...bills.map((bill) =>
        [
          ...(bill.restaurant ? [`Uz račun restorana ${bill.sellerName}`] : []),
          itemLines(bill, "sr", bill.items.filter((item) => item.isDrink)),
          fulfilmentText(order, bill),
        ].join("\n"),
      ),
      buyerText(order),
    ].join("\n\n"),
  };
}

const REFUND_REASONS = {
  late: "uplata je stigla posle isteka roka, a restorani više ne stižu za izabrani termin",
  duplicate: "porudžbina je već bila plaćena, pa je ovo druga uplata",
  amount: "iznos uplate se ne slaže sa iznosom porudžbine",
};

type Outgoing = { recipient: "customer" | "restaurant" | "servingo"; template: string; billId?: string } & (
  | { mail: Mail; sms?: undefined }
  | { sms: { to: string; text: string }; mail?: undefined }
);

/**
 * Sends each message by email or SMS and logs it. One place for every channel, so Viber can be added here
 * later (with SMS as its fallback) without touching the messages themselves.
 */
async function deliver(order: { id: string }, messages: Outgoing[]) {
  await Promise.all(
    messages.map(async ({ mail, sms, recipient, template, billId }) => {
      const { status, error } = mail ? await sendMail(mail) : await sendSms(sms!.to, sms!.text);
      await prisma.notification.create({
        data: { orderId: order.id, billId, recipient, toEmail: mail ? mail.to : sms!.to, channel: mail ? "email" : "sms", template, status, error },
      });
    }),
  );
}

/** Sets each restaurant bill's confirmation deadline once: 15 minutes of that restaurant's opening hours from now. */
async function startConfirmationClock(order: OrderWithBills) {
  const now = new Date();
  for (const bill of order.bills) {
    if (!bill.restaurant || bill.confirmBy || bill.status !== "new") continue;
    bill.confirmBy = confirmDeadline(now, parseHours(bill.restaurant.openingHours));
    await prisma.bill.updateMany({ where: { id: bill.id, confirmBy: null }, data: { confirmBy: bill.confirmBy } });
  }
}

/** The SMS a restaurant gets with each new order: short, with the link that confirms it. */
const restaurantSms = (
  order: OrderWithBills,
  bill: Bill & { restaurant: NonNullable<Bill["restaurant"]> },
  lead: string,
  withDeadline = true,
) => ({
  to: bill.restaurant.phone,
  text: `${lead} ${order.publicCode}, ${slotText(order, "sr")}.${withDeadline && bill.confirmBy ? ` Potvrdi do ${deadlineText(bill.confirmBy)}:` : ""} ${siteUrl()}${billUrl(bill.id)}`,
});

/** The customer's confirmation, each restaurant's own bill, and Servingo's list of drinks to buy. */
export async function notifyPaidOrder(order: OrderWithBills) {
  const settings = await prisma.settings.findUniqueOrThrow({ where: { id: 1 } });
  await startConfirmationClock(order);
  const drinkBills = order.bills.filter((bill) => bill.hasDrinks);
  await deliver(order, [
    { mail: customerMail(order), recipient: "customer", template: order.company ? "order-invoice" : "order-paid" },
    // The company's accounts get a copy of every order that goes on their invoice.
    ...(order.company && order.company.billingEmail.toLowerCase() !== order.email.toLowerCase()
      ? [{ mail: { ...customerMail(order), to: order.company.billingEmail }, recipient: "customer" as const, template: "order-invoice-copy" }]
      : []),
    ...order.bills.flatMap((bill) =>
      bill.restaurant
        ? [
            { mail: restaurantMail(order, { ...bill, restaurant: bill.restaurant }), recipient: "restaurant" as const, template: "bill-new", billId: bill.id },
            {
              sms: restaurantSms(order, { ...bill, restaurant: bill.restaurant }, "Servingo: nova porudžbina"),
              recipient: "restaurant" as const,
              template: "bill-new",
              billId: bill.id,
            },
          ]
        : [],
    ),
    ...(drinkBills.length > 0
      ? [{ mail: servingoDrinksMail(order, settings.servingoOrdersEmail, drinkBills), recipient: "servingo" as const, template: "drinks" }]
      : []),
  ]);
}

/** Money was taken but cannot count for the order; Servingo returns it by hand until the bank is connected. */
export async function notifyRefundNeeded(order: OrderWithBills, reason: keyof typeof REFUND_REASONS) {
  const settings = await prisma.settings.findUniqueOrThrow({ where: { id: 1 } });
  await deliver(order, [
    {
      recipient: "servingo",
      template: `refund-${reason}`,
      mail: {
        to: settings.servingoOrdersEmail,
        subject: `Potreban povraćaj novca: ${order.publicCode}`,
        text: [
          `Za porudžbinu ${order.publicCode} treba vratiti novac kupcu: ${REFUND_REASONS[reason]}.`,
          `Iznos porudžbine: ${priceSr(order.totalRsd)}\nTermin: ${slotText(order, "sr")}`,
          buyerText(order),
        ].join("\n\n"),
      },
    },
  ]);
}

// ── Restaurant confirmation ────────────────────────────────────────────────────

type RestaurantBill = Bill & { restaurant: NonNullable<Bill["restaurant"]> };

/** The deadline passed without a confirmation: the restaurant is asked again, by email and SMS. */
export async function notifyConfirmReminder(order: OrderWithBills, bill: RestaurantBill) {
  const link = `${siteUrl()}${billUrl(bill.id)}`;
  await deliver(order, [
    {
      recipient: "restaurant",
      template: "bill-reminder",
      billId: bill.id,
      mail: {
        to: bill.restaurant.orderEmail,
        subject: `Podsetnik: potvrdi porudžbinu ${order.publicCode}`,
        text: [
          `Porudžbina ${order.publicCode} za ${bill.sellerName} još nije potvrđena.`,
          `Termin: ${slotText(order, "sr")}\n${fulfilmentText(order, bill)}`,
          `Potvrdi je ili javi da ne možeš da je prihvatiš: ${link}`,
          "Ako ne stigne odgovor, Servingo će te pozvati telefonom.",
        ].join("\n\n"),
      },
    },
    { recipient: "restaurant", template: "bill-reminder", billId: bill.id, sms: restaurantSms(order, bill, "Servingo podsetnik: potvrdi porudžbinu", false) },
  ]);
}

/** Still no answer after the reminder: someone at Servingo calls the restaurant. */
export async function notifyConfirmOverdue(order: OrderWithBills, bill: RestaurantBill) {
  const settings = await prisma.settings.findUniqueOrThrow({ where: { id: 1 } });
  const text = `Restoran ${bill.sellerName} nije potvrdio porudžbinu ${order.publicCode} ni posle podsetnika. Pozovi ga: ${bill.restaurant.phone}.`;
  await deliver(order, [
    {
      recipient: "servingo",
      template: "bill-overdue",
      billId: bill.id,
      mail: {
        to: settings.servingoOrdersEmail,
        subject: `Nepotvrđena porudžbina ${order.publicCode}: ${bill.sellerName}`,
        text: [text, `Termin: ${slotText(order, "sr")}\n${fulfilmentText(order, bill)}`, buyerText(order), `Račun: ${siteUrl()}${billUrl(bill.id)}`].join("\n\n"),
      },
    },
    ...(process.env.SERVINGO_ALERT_PHONE
      ? [{ recipient: "servingo" as const, template: "bill-overdue", billId: bill.id, sms: { to: process.env.SERVINGO_ALERT_PHONE, text } }]
      : []),
  ]);
}

/** Every restaurant confirmed: the customer hears that the order is on. */
export async function notifyRestaurantsConfirmed(order: OrderWithBills) {
  const locale = parseLocale(order.locale);
  const t = dictionaryFor(locale);
  await deliver(order, [
    {
      recipient: "customer",
      template: "order-confirmed",
      mail: {
        to: order.email,
        subject: fill(t.email.confirmedSubject, { code: order.publicCode }),
        text: [
          fill(t.email.greeting, { name: order.customerName }),
          fill(t.email.confirmedText, { code: order.publicCode, slot: slotText(order, locale) }),
          fill(t.email.status, { link: siteUrl() + orderStatusUrl(order) }),
          t.email.thanks,
        ].join("\n\n"),
      },
    },
  ]);
}

/** A restaurant cannot take its part: Servingo finds another restaurant or refunds, and the customer is told we will call. */
export async function notifyBillRejected(order: OrderWithBills, bill: RestaurantBill, reason: string) {
  const settings = await prisma.settings.findUniqueOrThrow({ where: { id: 1 } });
  const locale = parseLocale(order.locale);
  const t = dictionaryFor(locale);
  const alert = `Restoran ${bill.sellerName} ne može da prihvati porudžbinu ${order.publicCode}. Razlog: ${reason || "nije naveden"}.`;
  await deliver(order, [
    {
      recipient: "servingo",
      template: "bill-rejected",
      billId: bill.id,
      mail: {
        to: settings.servingoOrdersEmail,
        subject: `Odbijena porudžbina ${order.publicCode}: ${bill.sellerName}`,
        text: [
          alert,
          "Javi se kupcu i dogovori drugi restoran ili povraćaj novca za ovaj račun.",
          `Termin: ${slotText(order, "sr")}\n${fulfilmentText(order, bill)}`,
          buyerText(order),
          itemLines(bill, "sr"),
          `Ukupno za račun: ${priceSr(bill.totalRsd)}`,
        ].join("\n\n"),
      },
    },
    ...(process.env.SERVINGO_ALERT_PHONE
      ? [{ recipient: "servingo" as const, template: "bill-rejected", billId: bill.id, sms: { to: process.env.SERVINGO_ALERT_PHONE, text: alert } }]
      : []),
    {
      recipient: "customer",
      template: "bill-rejected",
      billId: bill.id,
      mail: {
        to: order.email,
        subject: fill(t.email.rejectedSubject, { code: order.publicCode }),
        text: [
          fill(t.email.greeting, { name: order.customerName }),
          fill(t.email.rejectedText, { code: order.publicCode, restaurant: bill.sellerName }) +
            // Only when the order has other bills that still go ahead.
            (order.bills.length > 1 ? ` ${t.email.rejectedRest}` : ""),
          fill(t.email.status, { link: siteUrl() + orderStatusUrl(order) }),
        ].join("\n\n"),
      },
    },
  ]);
}

/**
 * Servingo settled a part the restaurant turned down: another restaurant makes it, or it is cancelled and refunded.
 * `allConfirmed` adds that the whole order now stands, instead of a separate "restaurants confirmed" email.
 */
export async function notifyBillResolved(order: OrderWithBills, bill: Bill, resolution: "other_restaurant" | "refunded", allConfirmed: boolean) {
  const locale = parseLocale(order.locale);
  const t = dictionaryFor(locale);
  const values = {
    code: order.publicCode,
    restaurant: bill.sellerName,
    replacement: bill.replacementName ?? "",
    slot: slotText(order, locale),
    amount: formatPrice(bill.totalRsd, locale, t),
  };
  // Something else in the order still goes ahead: a restaurant bill that counts, or Servingo's drinks.
  const othersGoing = order.bills.some((other) => other.id !== bill.id && (other.status !== "rejected" || other.resolution === "other_restaurant"));
  const body =
    resolution === "other_restaurant"
      ? fill(t.email.replacedText, values)
      : [fill(order.company ? t.email.refundedInvoiceText : t.email.refundedCardText, values), ...(othersGoing ? [t.email.refundedAllText] : [])].join(" ");
  await deliver(order, [
    {
      recipient: "customer",
      template: resolution === "other_restaurant" ? "bill-replaced" : "bill-refunded",
      billId: bill.id,
      mail: {
        to: order.email,
        subject: fill(resolution === "other_restaurant" ? t.email.replacedSubject : t.email.refundedSubject, values),
        text: [
          fill(t.email.greeting, { name: order.customerName }),
          allConfirmed ? `${body} ${t.email.nowAllConfirmed}` : body,
          fill(t.email.status, { link: siteUrl() + orderStatusUrl(order) }),
          t.email.thanks,
        ].join("\n\n"),
      },
    },
  ]);
}
