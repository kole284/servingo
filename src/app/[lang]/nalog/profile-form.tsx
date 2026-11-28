"use client";

import { useActionState } from "react";
import { Field } from "@/components/form-fields";
import { ChevronDownIcon } from "@/components/icons";
import { useI18n } from "@/i18n/provider";
import { useConfig } from "@/lib/config";
import { saveProfile } from "./actions";

type Profile = { name: string | null; phone: string | null; address: string | null; city: string | null };

export function ProfileForm({ profile }: { profile: Profile }) {
  const { t } = useI18n();
  const config = useConfig();
  const [state, action, pending] = useActionState(saveProfile, null);

  return (
    <form action={action} className="flex flex-col gap-5">
      <Field label={t.checkout.name} name="ime" autoComplete="name" defaultValue={profile.name ?? ""} />
      <Field label={t.checkout.phone} name="telefon" type="tel" autoComplete="tel" defaultValue={profile.phone ?? ""} />
      <Field label={t.checkout.address} name="adresa" autoComplete="street-address" defaultValue={profile.address ?? ""} />
      <label className="flex flex-col gap-2">
        <span className="text-[15px] font-medium">{t.checkout.city}</span>
        <span className="relative">
          <select
            name="grad"
            defaultValue={profile.city ?? ""}
            className="h-14 w-full appearance-none border border-line bg-bg px-5 pr-12 text-base focus:border-ink focus:outline-none"
          >
            <option value="">{t.checkout.cityPlaceholder}</option>
            {config.deliveryCities.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <ChevronDownIcon size={18} className="pointer-events-none absolute top-1/2 right-5 -translate-y-1/2" />
        </span>
      </label>
      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="h-12 caps-cta bg-cta px-7 text-on-cta hover:bg-cta-strong disabled:bg-line disabled:text-muted"
        >
          {t.account.save}
        </button>
        {state?.saved && (
          <p role="status" className="text-[15px]">
            {t.account.saved}
          </p>
        )}
      </div>
    </form>
  );
}
