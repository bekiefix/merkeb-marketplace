import { data } from "react-router";
import type { Route } from "./+types/admin.support";
import { SiteHeader } from "../components/SiteHeader";
import { TicketStatusBadge } from "../components/TicketThread";
import { requireAnyRole } from "../modules/auth/roles.server";
import { getHeaderUser } from "../modules/auth/session.server";
import { categoryLabel, TICKET_STATUS, timeAgo } from "../modules/support/help-content";
import { countQueue, listQueue, QUEUE_FILTERS, type QueueFilter } from "../modules/support/support.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Support queue — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user } = await requireAnyRole(request, ["support", "admin"]);
  const { headerUser, supabase, headers } = await getHeaderUser(request);
  const url = new URL(request.url);
  const raw = url.searchParams.get("status") ?? "open";
  const filter: QueueFilter = (QUEUE_FILTERS as string[]).includes(raw) ? (raw as QueueFilter) : "open";
  const search = (url.searchParams.get("q") ?? "").slice(0, 60);
  const [tickets, counts] = await Promise.all([listQueue(supabase, filter, user.id, search), countQueue(supabase, user.id)]);
  return data(
    { headerUser, tickets, counts, filter, search, myId: user.id },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const TABS: { key: QueueFilter; label: string }[] = [
  { key: "open", label: "Waiting for us" },
  { key: "mine", label: "Assigned to me" },
  { key: "answered", label: "Answered" },
  { key: "closed", label: "Closed" },
  { key: "all", label: "All" },
];

export default function SupportQueue({ loaderData }: Route.ComponentProps) {
  const { headerUser, tickets, counts, filter, search, myId } = loaderData;
  const countFor = (k: QueueFilter) => (k === "open" ? counts.open : k === "answered" ? counts.answered : k === "mine" ? counts.mine : null);

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10">
        <p className="text-sm font-semibold uppercase tracking-wider text-gold-700">Staff</p>
        <h1 className="mt-1 text-3xl font-bold text-ink">Support queue</h1>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="Ticket filters" className="flex flex-wrap gap-2">
            {TABS.map((t) => {
              const n = countFor(t.key);
              return (
                <a
                  key={t.key}
                  href={`/admin/support?status=${t.key}`}
                  aria-current={filter === t.key ? "page" : undefined}
                  className={`rounded-full px-4 py-2 text-sm font-semibold ${filter === t.key ? "bg-brand-700 text-white" : "bg-white text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50"}`}
                >
                  {t.label}
                  {n !== null && n > 0 && <span className={`ml-2 rounded-full px-1.5 text-xs ${t.key === "open" ? "bg-red-600 text-white" : "bg-brand-100 text-brand-800"}`}>{n}</span>}
                </a>
              );
            })}
          </nav>
          <form method="get" className="flex gap-2">
            <input type="hidden" name="status" value={filter} />
            <label htmlFor="q" className="sr-only">Search tickets</label>
            <input id="q" name="q" type="search" defaultValue={search} placeholder="ST-…, MZ-… or MK-…, name, subject" className="w-56 rounded-full border border-brand-200 px-4 py-2 text-sm" />
            <button className="rounded-full bg-gold-400 px-4 py-2 text-sm font-semibold text-ink">Search</button>
          </form>
        </div>

        {tickets.length === 0 ? (
          <p className="mt-8 rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center text-slate-600">
            {filter === "open" ? "🎉 No tickets are waiting. Nice work!" : "No tickets here."}
          </p>
        ) : (
          <div className="mt-6 overflow-x-auto rounded-2xl border border-brand-100 bg-white">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-cream text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Ticket</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Topic</th>
                  <th className="px-4 py-3">Last reply</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-50">
                {tickets.map((t) => {
                  const st = TICKET_STATUS[t.status];
                  return (
                    <tr key={t.id} className="hover:bg-cream">
                      <td className="px-4 py-3">
                        <a href={`/admin/support/${t.id}`} className="font-semibold text-ink hover:text-brand-700">{t.subject}</a>
                        <span className="block text-xs text-slate-500">
                          {t.ticket_number}{t.order_number ? ` · ${t.order_number}` : ""}
                          {t.assigned_to && <> · {t.assigned_to === myId ? "👤 you" : "👤 assigned"}</>}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{t.requester_name}</td>
                      <td className="px-4 py-3 text-slate-700">{categoryLabel(t.category)}</td>
                      <td className="px-4 py-3 text-slate-700">
                        {timeAgo(t.last_reply_at)}
                        <span className="block text-xs text-slate-500">by {t.last_reply_by === "staff" ? "support" : "customer"}</span>
                      </td>
                      <td className="px-4 py-3"><TicketStatusBadge status={t.status} label={st.label} className={st.className} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Page not found</h1>
      <a href="/" className="mt-6 font-semibold text-brand-700">← Home</a>
    </div>
  );
}
