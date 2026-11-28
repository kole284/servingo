"use client";

import { useActionState } from "react";
import { useI18n } from "@/i18n/provider";
import { addMemberAction, saveLimit } from "./actions";

const input = "h-12 min-w-0 flex-1 border border-line bg-bg px-4 text-base focus:border-ink focus:outline-none";
const button = "h-12 shrink-0 caps-cta bg-cta px-6 text-on-cta hover:bg-cta-strong disabled:bg-line disabled:text-muted";

export function LimitForm({ limit }: { limit: number | null }) {
  const { t } = useI18n();
  const [state, action, pending] = useActionState(saveLimit, null);
  return (
    <form action={action} className="flex max-w-md flex-col gap-2">
      <label htmlFor="limit" className="text-[15px] font-medium">
        {t.manager.limitLabel}
      </label>
      <div className="flex gap-2">
        <input id="limit" name="limit" inputMode="numeric" defaultValue={limit ?? ""} className={input} />
        <button type="submit" disabled={pending} className={button}>
          {t.manager.save}
        </button>
      </div>
      {state && (
        <p role={state.ok ? "status" : "alert"} className={state.ok ? "text-[15px]" : "border-l-2 border-cta pl-3 text-sm"}>
          {state.ok ? t.manager.saved : t.manager.limitInvalid}
        </p>
      )}
    </form>
  );
}

export function AddMemberForm() {
  const { t } = useI18n();
  const [state, action, pending] = useActionState(addMemberAction, null);
  return (
    // Remounting on every successful add empties the field for the next email.
    <form key={state?.ok ? state.at : "add"} action={action} className="flex max-w-md flex-col gap-2">
      <label htmlFor="novi-zaposleni" className="text-[15px] font-medium">
        {t.manager.addLabel}
      </label>
      <div className="flex gap-2">
        <input id="novi-zaposleni" name="email" type="email" required autoComplete="off" className={input} />
        <button type="submit" disabled={pending} className={button}>
          {t.manager.add}
        </button>
      </div>
      {state && !state.ok && (
        <p role="alert" className="border-l-2 border-cta pl-3 text-sm">
          {t.manager.emailInvalid}
        </p>
      )}
    </form>
  );
}
