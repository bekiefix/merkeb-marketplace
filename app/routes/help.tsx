import { useState } from "react";
import { data } from "react-router";
import type { Route } from "./+types/help";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { getHeaderUser } from "../modules/auth/session.server";
import { FAQ } from "../modules/support/help-content";
import { useT, useTx } from "../i18n/useT";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Help Center — Marzeneb" },
    { name: "description", content: "Answers about buying, payments, delivery, digital downloads and selling on Marzeneb." },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, headers } = await getHeaderUser(request);
  return data({ headerUser }, { headers });
}

export default function Help({ loaderData }: Route.ComponentProps) {
  const { headerUser } = loaderData;
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const t = useT();
  const tx = useTx();

  // Questions and answers in the visitor's language
  const all = FAQ.map((s) => ({
    id: s.id,
    icon: s.icon,
    title: t(`faq.sec.${s.id}`),
    items: Array.from({ length: s.count }, (_, i) => ({
      q: tx(`faq.${s.id}.${i + 1}.q`) ?? "",
      a: tx(`faq.${s.id}.${i + 1}.a`) ?? "",
    })),
  }));
  const sections = all
    .map((s) => ({ ...s, items: term ? s.items.filter((i) => `${i.q} ${i.a}`.toLowerCase().includes(term)) : s.items }))
    .filter((s) => s.items.length > 0);

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="flex-1">
        <section className="bg-brand-700 px-4 py-12 text-center text-white">
          <h1 className="text-3xl font-bold sm:text-4xl">{t("help.title")}</h1>
          <label htmlFor="faq-search" className="sr-only">{t("help.search_label")}</label>
          <input
            id="faq-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            placeholder={t("help.search_placeholder")}
            maxLength={60}
            className="mx-auto mt-6 block w-full max-w-xl rounded-full border-0 bg-white px-5 py-3 text-ink placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-gold-300"
          />
          <nav aria-label={t("help.topics")} className="mx-auto mt-6 flex max-w-3xl flex-wrap justify-center gap-2">
            {all.map((s) => (
              <a key={s.id} href={`#${s.id}`} className="rounded-full bg-white/10 px-4 py-1.5 text-sm font-semibold hover:bg-white/20">
                {s.icon} {s.title}
              </a>
            ))}
          </nav>
        </section>

        <div className="mx-auto max-w-3xl px-4 py-10">
          {sections.length === 0 && (
            <p className="rounded-2xl bg-white p-8 text-center text-slate-600 ring-1 ring-brand-100">
              {t("help.no_results", { q: search })}
            </p>
          )}
          {sections.map((s) => (
            <section key={s.id} id={s.id} className="mb-8 scroll-mt-24">
              <h2 className="text-xl font-bold text-ink">
                <span aria-hidden="true">{s.icon}</span> {s.title}
              </h2>
              <div className="mt-3 divide-y divide-brand-50 overflow-hidden rounded-2xl bg-white ring-1 ring-brand-100">
                {s.items.map((item) => (
                  <details key={item.q} className="group" open={Boolean(term)}>
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 font-semibold text-ink hover:bg-cream">
                      {item.q}
                      <span className="text-brand-700 transition group-open:rotate-45" aria-hidden="true">+</span>
                    </summary>
                    <p className="px-5 pb-4 text-sm leading-relaxed text-slate-700">{item.a}</p>
                  </details>
                ))}
              </div>
            </section>
          ))}

          <section className="mt-12 rounded-2xl bg-gold-50 p-6 text-center ring-1 ring-gold-200">
            <p className="text-3xl" aria-hidden="true">🛟</p>
            <h2 className="mt-2 text-xl font-bold text-ink">{t("help.still_need")}</h2>
            <p className="mt-1 text-sm text-slate-700">{t("help.still_need_text")}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-3">
              <a href="/help/contact" className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600">
                {t("help.contact")}
              </a>
              {headerUser && (
                <a href="/help/tickets" className="rounded-full border border-brand-200 bg-white px-6 py-2.5 font-semibold text-brand-800 hover:bg-brand-50">
                  {t("help.my_tickets")}
                </a>
              )}
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
