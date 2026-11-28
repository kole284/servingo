import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { fill, localePath } from "@/i18n/config";
import { getDictionary } from "@/i18n/server";
import { formatDate, slotLabel } from "@/lib/booking";
import { formatPrice } from "@/lib/menu";
import { employeeOrders, getEmployee } from "@/server/company";
import { orderStatusUrl } from "@/server/notifications";
import { effectiveStatus } from "@/server/orders";
import { signOut } from "./actions";
import { ProfileForm } from "./profile-form";
import { SignInForm } from "./sign-in-form";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getDictionary();
  return { title: `${t.account.title} | Servingo`, robots: { index: false } };
}

async function Account() {
  const { locale, t } = await getDictionary();
  const employee = await getEmployee();

  if (!employee) {
    return (
      <PageShell title={t.account.title} intro={t.account.intro}>
        <SignInForm />
      </PageShell>
    );
  }

  const orders = await employeeOrders(employee);
  return (
    <PageShell title={t.account.title} intro={fill(t.account.signedIn, { email: employee.email, company: employee.company.name })}>
      {employee.isManager && (
        <Link
          href={localePath(locale, "/nalog/firma")}
          className="-mt-4 mb-6 inline-flex h-12 items-center caps-cta bg-cta px-7 text-on-cta hover:bg-cta-strong"
        >
          {t.manager.link}
        </Link>
      )}
      <form action={signOut} className={employee.isManager ? "mb-10" : "-mt-4 mb-10"}>
        <button type="submit" className="text-[15px] font-medium underline underline-offset-4">
          {t.account.signOut}
        </button>
      </form>

      <div className="grid gap-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section aria-labelledby="podaci" className="flex flex-col gap-5 border-t border-ink pt-6">
          <h2 id="podaci" className="caps-title text-base">
            {t.account.profile}
          </h2>
          <p className="text-[15px] text-muted">{t.account.profileHint}</p>
          <ProfileForm profile={employee.profile} />
        </section>

        <section aria-labelledby="porudzbine" className="flex flex-col gap-5 border-t border-ink pt-6">
          <h2 id="porudzbine" className="caps-title text-base">
            {t.account.orders}
          </h2>
          {orders.length === 0 ? (
            <div className="flex flex-col items-start gap-4">
              <p className="text-[15px] text-muted">{t.account.noOrders}</p>
              <Link href={localePath(locale, "/restorani")} className="inline-flex h-12 items-center caps border border-ink px-7 hover:bg-surface">
                {t.account.browse}
              </Link>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-[15px]">
                <thead className="text-[13px] text-muted">
                  <tr className="border-b border-line">
                    <th className="py-2 pr-4 font-normal">{t.account.order}</th>
                    <th className="py-2 pr-4 font-normal">{t.account.slot}</th>
                    <th className="py-2 pr-4 text-right font-normal">{t.account.total}</th>
                    <th className="py-2 font-normal">{t.account.status}</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((order) => (
                    <tr key={order.publicCode} className="border-b border-line">
                      <td className="py-3 pr-4">
                        <Link href={orderStatusUrl(order)} className="font-medium underline underline-offset-4">
                          {order.publicCode}
                        </Link>
                      </td>
                      <td className="py-3 pr-4">
                        {formatDate(order.deliveryDate.toISOString().slice(0, 10), locale)}, {slotLabel(order.slotHour)}
                      </td>
                      <td className="py-3 pr-4 text-right tabular-nums">{formatPrice(order.totalRsd, locale, t)}</td>
                      <td className="py-3">{t.order.status[effectiveStatus(order) as keyof typeof t.order.status]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </PageShell>
  );
}

export default function AccountPage() {
  return (
    <Suspense>
      <Account />
    </Suspense>
  );
}
