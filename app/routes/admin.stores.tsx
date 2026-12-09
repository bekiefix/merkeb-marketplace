import { data, Form } from "react-router";
import type { Route } from "./+types/admin.stores";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, readSearch, requireStaff } from "../modules/admin/admin.server";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Stores — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type StoreRow = {
  id: string; name: string; slug: string; city: string | null; status: "active" | "suspended";
  verification_status: string; owner_name: string | null; created_at: string; active_listings: number; paid_orders: number;
};
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const url = new URL(request.url);
  const q = readSearch(url);
  const status = url.searchParams.get("status");
  const only = status === "active" || status === "suspended" ? status : null;
  const { data: stores } = await supabase.rpc("admin_search_stores", { search: q || null, only_status: only, max_rows: 100 });
  return data(
    { headerUser, roles, q, only, stores: (stores as StoreRow[] | null) ?? [] },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin", "moderator"]);
  const form = await request.formData();
  const intent = form.get("intent");
  const id = String(form.get("id") ?? "");
  if (UUID.test(id) && intent === "revoke") {
    const { error } = await supabase.rpc("admin_revoke_verification", { target_store: id, reason: String(form.get("reason") ?? "").slice(0, 1000) });
    if (error) return data({ ok: false, message: adminErrorText(error.message) }, { status: 400, headers });
    return data({ ok: true, message: "✓ Verified badge removed. The seller was notified." }, { headers });
  }
  if (UUID.test(id) && intent === "clear_social") {
    const { error } = await supabase.rpc("staff_clear_social_links", { target_store: id, reason: String(form.get("reason") ?? "").slice(0, 1000) });
    if (error) return data({ ok: false, message: adminErrorText(error.message) }, { status: 400, headers });
    return data({ ok: true, message: "✓ Social media links removed. The seller was notified." }, { headers });
  }
  if (!UUID.test(id) || (intent !== "suspend" && intent !== "reactivate")) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const { error } = await supabase.rpc("admin_set_store_status", {
    target_store: id,
    new_status: intent === "suspend" ? "suspended" : "active",
    reason: String(form.get("reason") ?? "").slice(0, 1000),
  });
  if (error) return data({ ok: false, message: adminErrorText(error.message) }, { status: 400, headers });
  return data({ ok: true, message: intent === "suspend" ? "Store suspended — it's hidden from buyers." : "Store is visible again." }, { headers });
}

export default function AdminStores({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, q, only, stores } = loaderData;
  return (
    <div className="flex flex-col">
      <AdminShell roles={roles} active="/admin/stores" title="Stores">
        <Form method="get" className="mt-4 flex flex-wrap gap-2">
          <label htmlFor="q" className="sr-only">Search stores</label>
          <input id="q" name="q" type="search" defaultValue={q} placeholder="Store or owner name" className="w-64 rounded-full border border-brand-200 px-4 py-2 text-sm" />
          <label htmlFor="status" className="sr-only">Status</label>
          <select id="status" name="status" defaultValue={only ?? ""} className="rounded-full border border-brand-200 bg-white px-4 py-2 text-sm">
            <option value="">All stores</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
          <button className="rounded-full bg-gold-400 px-5 py-2 text-sm font-semibold text-ink">Search</button>
        </Form>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}
        <div className="mt-4 overflow-x-auto rounded-2xl border border-brand-100 bg-white">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-cream text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Store</th><th className="px-4 py-3">Owner</th><th className="px-4 py-3 text-right">Live listings</th><th className="px-4 py-3 text-right">Orders</th><th className="px-4 py-3">Status</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-brand-50">
              {stores.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No stores found.</td></tr>}
              {stores.map((s) => (
                <tr key={s.id} className="align-top">
                  <td className="px-4 py-3">
                    {s.status === "active" ? <a href={`/store/${s.slug}`} className="font-semibold text-ink hover:text-brand-700">{s.name}</a> : <span className="font-semibold text-ink">{s.name}</span>}
                    <span className="block text-xs text-slate-500">{s.city ?? "—"} · opened {formatDateTime(s.created_at)} · {s.verification_status}</span>
                  </td>
                  <td className="px-4 py-3 text-slate-700">{s.owner_name ?? "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{s.active_listings}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{s.paid_orders}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-3 py-1 text-xs font-semibold ${s.status === "active" ? "bg-brand-100 text-brand-800" : "bg-red-100 text-red-800"}`}>{s.status === "active" ? "Active" : "Suspended"}</span>
                  </td>
                  <td className="space-y-2 px-4 py-3 text-right">
                    {s.verification_status === "verified" && <div><ReasonAction intent="revoke" id={s.id} label="Remove ✓" /></div>}
                    <div><ReasonAction intent="clear_social" id={s.id} label="Remove social links" danger /></div>
                    {s.status === "active" ? <ReasonAction intent="suspend" id={s.id} label="Suspend" danger /> : <ReasonAction intent="reactivate" id={s.id} label="Reactivate" />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
