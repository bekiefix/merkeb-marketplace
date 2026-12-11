// Shared layout for /privacy, /terms and /account-deletion.
import type { ReactNode } from "react";
import { SiteHeader } from "./SiteHeader";
import { SiteFooter } from "./SiteFooter";
import type { HeaderUser } from "../modules/auth/session.server";
import type { LegalSection } from "../modules/legal/legal";
import { LEGAL_UPDATED } from "../modules/legal/legal";
import { useLocale, useT } from "../i18n/useT";

export function LegalPage({ headerUser, title, sections, children }: {
  headerUser: HeaderUser | null; title: string; sections: LegalSection[]; children?: ReactNode;
}) {
  const t = useT();
  const locale = useLocale();
  const updated = new Date(`${LEGAL_UPDATED}T00:00:00Z`).toLocaleDateString(locale, { dateStyle: "long", timeZone: "UTC" });

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/help" className="text-sm font-semibold text-brand-700">{t("help.back")}</a>
        <h1 className="mt-3 text-3xl font-bold text-ink">{title}</h1>
        <p className="mt-2 text-sm text-slate-500">{t("legal.updated", { date: updated })}</p>
        {locale !== "en" && (
          <p className="mt-4 rounded-xl bg-gold-50 p-3 text-sm text-gold-900">{t("legal.english_only")}</p>
        )}
        {children}
        <div lang="en" dir="ltr" className="mt-8 space-y-8 text-slate-700">
          {sections.map((s) => (
            <section key={s.heading}>
              <h2 className="text-xl font-bold text-ink">{s.heading}</h2>
              {s.paragraphs.map((p) => <p key={p} className="mt-3 leading-relaxed">{p}</p>)}
              {s.bullets && (
                <ul className="mt-3 list-disc space-y-2 ps-6 leading-relaxed">
                  {s.bullets.map((b) => <li key={b}>{b}</li>)}
                </ul>
              )}
            </section>
          ))}
        </div>
        <nav className="mt-12 flex flex-wrap gap-x-6 gap-y-2 border-t border-brand-100 pt-6 text-sm font-semibold text-brand-700">
          <a href="/privacy">{t("footer.privacy")}</a>
          <a href="/terms">{t("footer.terms")}</a>
          <a href="/account-deletion">{t("legal.deletion_title")}</a>
          <a href="/help/contact">{t("footer.contact")}</a>
        </nav>
      </main>
      <SiteFooter />
    </div>
  );
}
