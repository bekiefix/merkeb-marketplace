import { data, Form } from "react-router";
import type { Route } from "./+types/admin.audit";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { requireStaff } from "../modules/admin/admin.server";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Audit log — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type LogRow = { id: number; actor_name: string; action: string; target_type: string; target_label: string | null; reason: string | null; created_at: string };
const TYPES = ["user", "store", "listing", "review", "report", "voucher", "dispute", "verification", "order", "settings"];

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const type = new URL(request.url).searchParams.get("type") ?? "";
  let query = supabase
    .from("admin_audit_log")
    .select("id, actor_name, action, target_type, target_label, reason, created_at")
    .order("id", { ascending: false })
    .limit(300);
  if (TYPES.includes(type)) query = query.eq("target_type", type);
  const { data: rows } = await query;
  return data(
    { headerUser, roles, type: TYPES.includes(type) ? type : "", rows: (rows as LogRow[] | null) ?? [] },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export default function AdminAudit({ loaderData }: Route.ComponentProps) {
  const { headerUser, roles, type, rows } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/audit" title="Audit log">
        <p className="mt-2 text-sm text-slate-600">Every staff action, newest first. Entries can't be edited or deleted — not even by admins.</p>
        <Form method="get" className="mt-4 flex gap-2">
          <label htmlFor="type" className="sr-only">Type</label>
          <select id="type" name="type" defaultValue={type} className="rounded-full border border-brand-200 bg-white px-4 py-2 text-sm">
            <option value="">Everything</option>
            {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <button className="rounded-full bg-gold-400 px-5 py-2 text-sm font-semibold text-ink">Filter</button>
        </Form>
        <ol className="mt-4 divide-y divide-brand-50 overflow-hidden rounded-2xl bg-white ring-1 ring-brand-100">
          {rows.length === 0 && <li className="px-4 py-8 text-center text-sm text-slate-500">Nothing logged yet.</li>}
          {rows.map((r) => (
            <li key={r.id} className="px-4 py-3 text-sm">
              <p>
                <strong className="text-ink">{r.actor_name}</strong>{" "}
                <code className="rounded bg-cream px-1.5 py-0.5 text-xs text-brand-800">{r.action}</code>{" "}
                <span className="text-slate-700">{r.target_label ?? r.target_type}</span>
              </p>
              {r.reason && <p className="mt-0.5 text-slate-600">“{r.reason}”</p>}
              <p className="mt-0.5 text-xs text-slate-500">#{r.id} · {formatDateTime(r.created_at)}</p>
            </li>
          ))}
        </ol>
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
