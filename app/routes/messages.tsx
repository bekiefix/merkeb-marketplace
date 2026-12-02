import { data, redirect } from "react-router";
import type { Route } from "./+types/messages";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser } from "../modules/auth/session.server";
import { listConversations } from "../modules/messaging/messages.server";
import { useLocale, useT } from "../i18n/useT";
import { formatDate, formatTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Messages — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/messages", { headers });
  const tab = new URL(request.url).searchParams.get("tab") === "selling" ? "selling" : "buying";
  const all = await listConversations(supabase, user.id);
  return data(
    {
      headerUser,
      tab,
      conversations: all.filter((c) => (tab === "selling" ? c.role === "seller" : c.role === "buyer")),
      unreadBuying: all.filter((c) => c.role === "buyer" && c.unread).length,
      unreadSelling: all.filter((c) => c.role === "seller" && c.unread).length,
      hasSelling: all.some((c) => c.role === "seller"),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

function when(iso: string | null, locale: string) {
  if (!iso) return "";
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? formatTime(iso, locale) : formatDate(iso, locale, { day: "numeric", month: "short" });
}

export default function Messages({ loaderData }: Route.ComponentProps) {
  const { headerUser, tab, conversations, unreadBuying, unreadSelling, hasSelling } = loaderData;
  const t = useT();
  const locale = useLocale();
  const tabs = [
    { key: "buying", label: t("msg.tab_buying"), unread: unreadBuying },
    ...(hasSelling || tab === "selling" ? [{ key: "selling", label: t("msg.tab_selling"), unread: unreadSelling }] : []),
  ];

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <h1 className="text-3xl font-bold text-ink">{t("msg.title")}</h1>
        {tabs.length > 1 && (
          <nav className="mt-6 flex gap-2" aria-label={t("msg.folders")}>
            {tabs.map((t) => (
              <a
                key={t.key}
                href={t.key === "buying" ? "/messages" : "/messages?tab=selling"}
                aria-current={tab === t.key ? "page" : undefined}
                className={`rounded-full px-4 py-2 text-sm font-semibold ${tab === t.key ? "bg-brand-700 text-white" : "bg-white text-brand-800 hover:bg-brand-50"}`}
              >
                {t.label}
                {t.unread > 0 && <span className="ms-2 rounded-full bg-red-600 px-1.5 text-xs text-white">{t.unread}</span>}
              </a>
            ))}
          </nav>
        )}

        {conversations.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
            <p className="text-4xl" aria-hidden="true">💬</p>
            <p className="mt-3 font-semibold text-ink">{t("msg.empty")}</p>
            <p className="mt-1 text-sm text-slate-600">
              {tab === "selling" ? t("msg.empty_selling") : t("msg.empty_buying")}
            </p>
          </div>
        ) : (
          <ul className="mt-6 divide-y divide-brand-50 overflow-hidden rounded-2xl border border-brand-100 bg-white">
            {conversations.map((c) => (
              <li key={c.id}>
                <a href={`/messages/${c.id}`} className={`flex items-center gap-4 p-4 hover:bg-cream ${c.unread ? "bg-gold-50" : ""}`}>
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-bold ${c.role === "buyer" ? "bg-gold-400 text-ink" : "bg-brand-700 text-gold-300"}`}>
                    {c.otherInitials}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className={`truncate ${c.unread ? "font-bold text-ink" : "font-semibold text-ink"}`}>{c.otherName}</span>
                      <span className="shrink-0 text-xs text-slate-500">{when(c.lastAt, locale)}</span>
                    </span>
                    <span className={`block truncate text-sm ${c.unread ? "font-semibold text-ink" : "text-slate-600"}`}>
                      {c.blocked ? t("msg.blocked_prefix") : ""}
                      {c.preview}
                    </span>
                  </span>
                  {c.unread && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-red-600" aria-label={t("msg.unread")} />}
                </a>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
