"use client";

import { useActionState } from "react";
import { resolveBill } from "../actions";

const OPTIONS = [
  {
    value: "other_restaurant",
    label: "Drugi restoran preuzima",
    hint: "Po istoj ceni. Deo ostaje na računu i na fakturi firme. Upiši naziv restorana ispod.",
  },
  {
    value: "refunded",
    label: "Otkazano, novac se vraća",
    hint: "Deo se ne naplaćuje i ne ide na fakturu firme. Uplatu karticom vrati ručno dok banka nije povezana.",
  },
  {
    value: "restaurant_accepted",
    label: "Restoran ipak prihvata",
    hint: "Račun se vraća na „Potvrđena“ i ide dalje kao svaki drugi.",
  },
] as const;

/** Servingo's answer to a bill the restaurant turned down. */
export function ResolveForm({ billId }: { billId: string }) {
  const [state, action, pending] = useActionState(resolveBill.bind(null, billId), null);
  return (
    <form action={action} className="flex flex-col gap-3 border-l-2 border-cta bg-accent-soft px-5 py-4">
      <p className="text-[15px] font-medium">Kako je rešeno?</p>
      <fieldset className="flex flex-col gap-3">
        <legend className="sr-only">Rešenje</legend>
        {OPTIONS.map((option) => (
          <label key={option.value} className="flex gap-3 text-[15px]">
            <input type="radio" name="resenje" value={option.value} required className="mt-1 accent-[var(--color-cta)]" />
            <span>
              {option.label}
              <span className="block text-[13px] text-muted">{option.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1 text-[14px]">
        Restoran koji preuzima (vidi ga kupac, samo za „Drugi restoran preuzima“)
        <input name="zamena" maxLength={120} className="h-10 border border-line bg-bg px-3 text-[15px]" />
      </label>
      <label className="flex flex-col gap-1 text-[14px]">
        Napomena (vidi je samo Servingo)
        <textarea name="napomena" rows={2} maxLength={500} className="border border-line bg-bg px-3 py-2 text-[15px]" />
      </label>
      {state && !state.ok && (
        <p role="alert" className="text-[14px] font-medium">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className="h-10 self-start caps-cta bg-cta px-5 text-on-cta hover:bg-cta-strong disabled:bg-line">
        Sačuvaj rešenje
      </button>
    </form>
  );
}
