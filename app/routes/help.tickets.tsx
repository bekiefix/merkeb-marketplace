import { data, redirect } from "react-router";
import type { Route } from "./+types/help.tickets";
import { SiteHeader } from "../components/SiteHeader";
import { TicketStatusBadge } from "../components/TicketThread";
import { getHeaderUser } from "../modules/auth/session.server";
import { TICKET_STATUS } from "../modules/support/help-content";
import { useT, useTimeAgo, useTx } from "../i18n/useT";
import { listMyTickets } from "../modules/support/support.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "My support tickets — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/help/tickets", { headers });
  const tickets = await listMyTickets(supabase, user.id);
  return data({ headerUser, tickets }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

export default function MyTickets({ loaderData }: Route.ComponentProps) {
  const { headerUser, tickets } = loaderData;
  const t = useT();
  const tx = useTx();
  const timeAgo = useTimeAgo();
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/help" className="text-sm font-semibold text-brand-700">{t("help.back")}</a>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-bold text-ink">{t("help.tickets_title")}</h1>
          <a href="/help/contact" className="rounded-full bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600">{t("help.new_ticket")}</a>
        </div>

        {tickets.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
            <p className="text-4xl" aria-hidden="true">🛟</p>
            <p className="mt-3 font-semibold text-ink">{t("help.no_tickets")}</p>
            <p className="mt-1 text-sm text-slate-600">{t("help.no_tickets_hint")}</p>
          </div>
        ) : (
          <ul className="mt-6 divide-y divide-brand-50 overflow-hidden rounded-2xl border border-brand-100 bg-white">
            {tickets.map((tk) => {
              const st = TICKET_STATUS[tk.status];
              return (
                <li key={tk.id}>
                  <a href={`/help/tickets/${tk.id}`} className={`flex flex-wrap items-center gap-3 px-5 py-4 hover:bg-cream ${tk.status === "answered" ? "bg-brand-50/60" : ""}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-ink">{tk.subject}</span>
                      <span className="block text-xs text-slate-500">
                        {tk.ticket_number} · {tx(`tcat.${tk.category}`)}
                        {tk.order_number ? ` · ${t("help.ticket_order", { number: tk.order_number })}` : ""} · {t("help.updated", { when: timeAgo(tk.last_reply_at) })}
                      </span>
                    </span>
                    <TicketStatusBadge status={tk.status} label={t(`tstatus.${tk.status}`)} className={st.className} />
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
