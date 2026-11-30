import { data, redirect } from "react-router";
import type { Route } from "./+types/help.tickets";
import { SiteHeader } from "../components/SiteHeader";
import { TicketStatusBadge } from "../components/TicketThread";
import { getHeaderUser } from "../modules/auth/session.server";
import { categoryLabel, TICKET_STATUS, timeAgo } from "../modules/support/help-content";
import { listMyTickets } from "../modules/support/support.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "My support tickets — Merkeb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/help/tickets", { headers });
  const tickets = await listMyTickets(supabase, user.id);
  return data({ headerUser, tickets }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

export default function MyTickets({ loaderData }: Route.ComponentProps) {
  const { headerUser, tickets } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/help" className="text-sm font-semibold text-brand-700">← Help Center</a>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-bold text-ink">My support tickets</h1>
          <a href="/help/contact" className="rounded-full bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600">+ New ticket</a>
        </div>

        {tickets.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
            <p className="text-4xl" aria-hidden="true">🛟</p>
            <p className="mt-3 font-semibold text-ink">No tickets yet</p>
            <p className="mt-1 text-sm text-slate-600">Check the Help Center first — most answers are there.</p>
          </div>
        ) : (
          <ul className="mt-6 divide-y divide-brand-50 overflow-hidden rounded-2xl border border-brand-100 bg-white">
            {tickets.map((t) => {
              const st = TICKET_STATUS[t.status];
              return (
                <li key={t.id}>
                  <a href={`/help/tickets/${t.id}`} className={`flex flex-wrap items-center gap-3 px-5 py-4 hover:bg-cream ${t.status === "answered" ? "bg-brand-50/60" : ""}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-ink">{t.subject}</span>
                      <span className="block text-xs text-slate-500">
                        {t.ticket_number} · {categoryLabel(t.category)}{t.order_number ? ` · Order ${t.order_number}` : ""} · updated {timeAgo(t.last_reply_at)}
                      </span>
                    </span>
                    <TicketStatusBadge status={t.status} label={st.label} className={st.className} />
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
