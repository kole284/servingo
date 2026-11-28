"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { fill } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import { finishSignIn, startSignIn } from "./actions";

const input = "h-14 border border-line bg-bg px-5 text-base focus:border-ink focus:outline-none";
const button = "h-14 caps-cta bg-cta px-7 text-on-cta hover:bg-cta-strong disabled:bg-line disabled:text-muted";

/** Email, then the code mailed to it. The company code is asked for only when the email is at several companies. */
export function SignInForm() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [companyCode, setCompanyCode] = useState("");
  const [needsCompany, setNeedsCompany] = useState(false);
  const [sent, setSent] = useState<{ companyId: string; email: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch {
      setError(t.checkout.errors.generic);
    } finally {
      setBusy(false);
    }
  };

  const start = (e?: FormEvent) => {
    e?.preventDefault();
    if (!email.trim()) return;
    void run(async () => {
      const result = await startSignIn(email, companyCode, locale);
      if (result.ok) {
        setSent(result);
        setCode("");
      } else if (result.reason === "company_ambiguous") {
        setNeedsCompany(true);
        setError(t.account.company_ambiguous);
      } else {
        // Without a company code there is no "this company" yet, so the general message fits better.
        setError(result.reason === "company_email" && !companyCode.trim() ? t.account.notFound : t.checkout.errors[result.reason]);
      }
    });
  };

  const finish = (e: FormEvent) => {
    e.preventDefault();
    if (!sent || code.length !== 6) return;
    void run(async () => {
      const result = await finishSignIn(sent.companyId, sent.email, code);
      if (result.ok) router.refresh();
      else setError(t.checkout.errors[result.reason]);
    });
  };

  const errorText = error && (
    <p id="prijava-greska" role="alert" className="border-l-2 border-cta pl-3 text-sm">
      {error}
    </p>
  );

  if (sent) {
    return (
      <form onSubmit={finish} className="flex max-w-md flex-col gap-5">
        <p className="text-[15px]">{fill(t.account.codeSent, { email: sent.email })}</p>
        <label className="flex flex-col gap-2">
          <span className="text-[15px] font-medium">{t.account.code}</span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "prijava-greska" : undefined}
            className={`${input} tracking-[0.3em]`}
          />
        </label>
        {errorText}
        <button type="submit" disabled={busy || code.length !== 6} className={button}>
          {t.account.signIn}
        </button>
        <div className="flex gap-6 text-sm">
          <button type="button" onClick={() => start()} disabled={busy} className="underline underline-offset-4 disabled:text-muted">
            {t.checkout.companyResend}
          </button>
          <button
            type="button"
            onClick={() => {
              setSent(null);
              setError(null);
            }}
            className="underline underline-offset-4"
          >
            {t.account.otherEmail}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={start} className="flex max-w-md flex-col gap-5">
      <label className="flex flex-col gap-2">
        <span className="text-[15px] font-medium">{t.account.email}</span>
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          aria-invalid={error && !needsCompany ? true : undefined}
          aria-describedby={error ? "prijava-greska" : undefined}
          className={input}
        />
      </label>
      {needsCompany && (
        <label className="flex flex-col gap-2">
          <span className="text-[15px] font-medium">{t.account.companyCode}</span>
          <input
            value={companyCode}
            onChange={(e) => setCompanyCode(e.target.value)}
            autoComplete="off"
            autoFocus
            className={`${input} uppercase`}
          />
        </label>
      )}
      {errorText}
      <button type="submit" disabled={busy || !email.trim()} className={button}>
        {t.account.sendCode}
      </button>
    </form>
  );
}
