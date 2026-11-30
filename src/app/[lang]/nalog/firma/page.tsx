import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageShell } from "@/components/page-shell";
import { fill, localePath } from "@/i18n/config";
import { getDictionary } from "@/i18n/server";
import { formatDate, formatMonth } from "@/lib/booking";
import { formatPrice } from "@/lib/menu";
import { getManager, managerOverview } from "@/server/company-manager";
import { isMonth, monthOf, shiftMonth } from "@/server/company-month";
import { removeMemberAction, restoreMemberAction } from "./actions";
import { AddMemberForm, LimitForm } from "./manager-forms";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getDictionary();
  return { title: `${t.manager.title} | Servingo`, robots: { index: false } };
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-5 border-t border-ink pt-6">
      <h2 id={id} className="caps-title text-base">
        {title}
      </h2>
      {children}
    </section>
  );
}

const th = "py-2 pr-4 font-normal";
const td = "py-3 pr-4";

async function Panel({ searchParams }: PageProps<"/[lang]/nalog/firma">) {
  const { locale, t } = await getDictionary();
  const manager = await getManager();
  // Not signed in, or not a manager: the account page signs in or shows the employee's own view.
  if (!manager) redirect(localePath(locale, "/nalog"));

  const asked = (await searchParams).mesec;
  const current = monthOf(new Date());
  const month = typeof asked === "string" && isMonth(asked) && asked <= current ? asked : current;
  const data = await managerOverview(manager, month);
  const price = (amount: number) => formatPrice(amount, locale, t);
  const monthLink = (to: string) => `${localePath(locale, "/nalog/firma")}?mesec=${to}`;
  const date = (at: Date) => formatDate(at.toISOString().slice(0, 10), locale);

  return (
    <PageShell title={t.manager.title} intro={fill(t.manager.intro, { company: manager.company.name })}>
      <Link href={localePath(locale, "/nalog")} className="-mt-4 mb-10 inline-block text-[15px] font-medium underline underline-offset-4">
        {t.manager.back}
      </Link>

      <div className="flex flex-col gap-14">
        <Section id="mesec" title={formatMonth(month, locale)}>
          <nav className="flex gap-6 text-[15px]">
            <Link href={monthLink(shiftMonth(month, -1))} className="underline underline-offset-4">
              ← {t.manager.prev}
            </Link>
            {month < current && (
              <Link href={monthLink(shiftMonth(month, 1))} className="underline underline-offset-4">
                {t.manager.next} →
              </Link>
            )}
          </nav>

          <dl className="grid gap-px overflow-hidden border border-line bg-line sm:grid-cols-2 lg:grid-cols-5">
            {[
              [t.manager.orders, String(data.orders.length)],
              [t.manager.food, price(data.totals.subtotalRsd)],
              [t.manager.delivery, price(data.totals.deliveryRsd)],
              [t.manager.fee, price(data.totals.feeRsd)],
              [t.manager.total, price(data.totals.totalRsd)],
            ].map(([label, value]) => (
              <div key={label} className="flex flex-col gap-1 bg-bg p-5">
                <dt className="text-[13px] text-muted">{label}</dt>
                <dd className="text-lg font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>

          <h3 className="text-[15px] font-medium">{t.manager.byEmployee}</h3>
          {data.byEmployee.length === 0 ? (
            <p className="text-[15px] text-muted">{t.manager.noOrders}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-[15px]">
                <thead className="text-[13px] text-muted">
                  <tr className="border-b border-line">
                    <th className={th}>{t.manager.employee}</th>
                    <th className={th}>{t.manager.email}</th>
                    <th className={`${th} text-right`}>{t.manager.count}</th>
                    <th className={`${th} text-right`}>{t.manager.spent}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byEmployee.map((row) => (
                    <tr key={row.email} className="border-b border-line">
                      <td className={td}>{row.name}</td>
                      <td className={td}>{row.email}</td>
                      <td className={`${td} text-right tabular-nums`}>{row.orders}</td>
                      <td className={`${td} text-right tabular-nums`}>
                        {data.monthlyLimitRsd && month === current
                          ? fill(t.manager.ofLimit, { spent: price(row.totalRsd), limit: price(data.monthlyLimitRsd) })
                          : price(row.totalRsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <a href={`/api/firma/csv?mesec=${month}`} className="self-start inline-flex h-12 items-center caps border border-ink px-6 hover:bg-surface">
            {t.manager.csv}
          </a>
        </Section>

        <Section id="limit" title={t.manager.limit}>
          <p className="max-w-[60ch] text-[15px] text-muted">{t.manager.limitHint}</p>
          <LimitForm limit={data.monthlyLimitRsd} />
        </Section>

        <Section id="zaposleni" title={t.manager.people}>
          <p className="max-w-[60ch] text-[15px] text-muted">{t.manager.peopleHint}</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[15px]">
              <thead className="text-[13px] text-muted">
                <tr className="border-b border-line">
                  <th className={th}>{t.manager.email}</th>
                  <th className={th}>{t.manager.name}</th>
                  <th className={th}>{t.manager.access}</th>
                  <th className={th}>{t.manager.lastSignIn}</th>
                  <th className={th}>
                    <span className="sr-only">{t.manager.remove}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.people.map((person) => (
                  <tr key={person.email} className="border-b border-line">
                    <td className={td}>{person.email}</td>
                    <td className={td}>{person.name ?? "—"}</td>
                    <td className={td}>
                      {[person.manager && t.manager.manager, person.onList ? t.manager.onList : !person.manager && t.manager.noAccess]
                        .filter(Boolean)
                        .join(", ")}
                    </td>
                    <td className={td}>{person.lastSignInAt ? date(person.lastSignInAt) : "—"}</td>
                    <td className="py-3 text-right">
                      {person.onList ? (
                        <form action={removeMemberAction.bind(null, person.email)}>
                          <button type="submit" className="underline underline-offset-4">
                            {t.manager.remove}
                          </button>
                        </form>
                      ) : (
                        !person.manager && (
                          <form action={restoreMemberAction.bind(null, person.email)}>
                            <button type="submit" className="underline underline-offset-4">
                              {t.manager.restore}
                            </button>
                          </form>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <AddMemberForm />
        </Section>

        <Section id="fakture" title={t.manager.invoices}>
          {data.invoices.length === 0 ? (
            <p className="text-[15px] text-muted">{t.manager.noInvoices}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-[15px]">
                <thead className="text-[13px] text-muted">
                  <tr className="border-b border-line">
                    <th className={th}>{t.manager.invoice}</th>
                    <th className={th}>{t.manager.invoiceMonth}</th>
                    <th className={`${th} text-right`}>{t.manager.invoiceTotal}</th>
                    <th className={th}>{t.manager.invoiceStatus}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.invoices.map((invoice) => (
                    <tr key={invoice.number} className="border-b border-line">
                      <td className={td}>{invoice.number}</td>
                      <td className={td}>{formatMonth(invoice.month, locale)}</td>
                      <td className={`${td} text-right tabular-nums`}>{price(invoice.totalRsd)}</td>
                      <td className={td}>{invoice.paidAt ? t.manager.paid : t.manager.unpaid}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>
    </PageShell>
  );
}

export default function ManagerPage(props: PageProps<"/[lang]/nalog/firma">) {
  return (
    <Suspense>
      <Panel {...props} />
    </Suspense>
  );
}
