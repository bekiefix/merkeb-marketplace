import { data } from "react-router";
import type { Route } from "./+types/admin.disputes";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { requireStaff } from "../modules/admin/admin.server";
import { DISPUTE_COLUMNS, type DisputeRow } from "../modules/disputes/disputes.server";
import { DISPUTE_STATUS, RESOLUTION, reasonLabel } from "../modules/disputes/dispute-labels";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Disputes — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

const FILTERS = [
  { key: "escalated", label: "Marzeneb must decide" },
  { key: "active", label: "Between buyer & seller" },
  { key: "done", label: "Finished" },
] as const;

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "support", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const raw = new URL(request.url).searchParams.get("show") ?? "escalated";
  const show = FILTERS.some((f) => f.key === raw) ? raw : "escalated";
  let q = supabase.from("disputes").select(DISPUTE_COLUMNS).limit(200);
  if (show === "escalated") q = q.eq("status", "escalated").order("escalated_at", { ascending: true });
  else if (show === "active") q = q.in("status", ["open", "seller_declined"]).order("created_at", { ascending: true });
  else q = q.in("status", ["resolved", "closed"]).order("resolved_at", { ascending: false });
  const { data: rows } = await q;
  return data(
    { headerUser, roles, show, rows: (rows as unknown as DisputeRow[] | null) ?? [], now: Date.now() },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export default function AdminDisputes({ loaderData }: Route.ComponentProps) {
  const { headerUser, roles, show, rows, now } = loaderData;
  const money = (m: number) => formatMoney({ amountMinor: m, currency: "ETB" });
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/disputes" title="Disputes">
        <nav aria-label="Dispute filter" className="mt-4 flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <a key={f.key} href={`/admin/disputes?show=${f.key}`} aria-current={show === f.key ? "page" : undefined}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold ${show === f.key ? "bg-ink text-white" : "bg-white text-slate-700 ring-1 ring-brand-100"}`}>
              {f.label}
            </a>
          ))}
        </nav>
        <p className="mt-3 text-xs text-slate-500">
          {roles.includes("admin") ? "Open a dispute to read it, write to both sides, and decide the refund." : "You can read disputes and write to both sides. Only admins decide refunds."}
        </p>
        {rows.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center text-sm text-slate-600">{show === "escalated" ? "🎉 Nothing waiting for a decision." : "Nothing here."}</p>
        ) : (
          <ul className="mt-4 divide-y divide-brand-50 overflow-hidden rounded-2xl bg-white ring-1 ring-brand-100">
            {rows.map((d) => {
              const st = DISPUTE_STATUS[d.status];
              const late = d.status === "open" && new Date(d.seller_deadline).getTime() <= now;
              return (
                <li key={d.id}>
                  <a href={`/disputes/${d.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-cream">
                    <span>
                      <span className="font-semibold text-ink">{reasonLabel(d.reason)}</span>
                      <span className="block text-xs text-slate-500">
                        {d.order_number} · {d.store_name} · asked {money(d.requested_refund_minor)} · opened {formatDateTime(d.created_at)}
                        {late && <strong className="ml-1 text-red-700">· seller is late</strong>}
                      </span>
                      {d.resolution && <span className="block text-xs text-slate-600">{RESOLUTION[d.resolution]}{d.refund_minor > 0 ? ` · ${money(d.refund_minor)}` : ""}</span>}
                    </span>
                    <span className={`rounded-full px-3 py-1 text-xs font-semibold ${st.className}`}>{st.label}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
