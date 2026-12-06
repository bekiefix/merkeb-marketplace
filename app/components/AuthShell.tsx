import type { ReactNode } from "react";
import { Logo } from "./Logo";
import { useT } from "../i18n/useT";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { useTestMode } from "../i18n/useTestMode";

// Centered card layout used by sign-in and sign-up pages.
export function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const t = useT();
  const testMode = useTestMode();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="mb-6 text-sm">
        <LanguageSwitcher />
      </div>
      <a href="/" aria-label={t("header.home")} className="mb-8">
        <Logo size={40} />
      </a>
      <div className="w-full max-w-md rounded-2xl border border-brand-100 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-2xl font-bold text-ink">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
      {testMode && <p className="mt-6 text-center text-xs text-slate-500">{t("auth.prototype")}</p>}
    </div>
  );
}
