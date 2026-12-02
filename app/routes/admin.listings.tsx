import { data, Form } from "react-router";
import type { Route } from "./+types/admin.listings";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, readSearch, requireStaff } from "../modules/admin/admin.server";
import { formatMoney } from "../lib/money";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Listings — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type ListingRow = {
  id: string; title: string; slug: string; status: "draft" | "active" | "paused" | "removed"; department: string;
  price_minor: number; store_name: string; store_slug: string; store_status: string; created_at: string;
};
const UUID = /^[0-9a-f-]{36}$/i;
const STATUSES = ["active", "paused", "draft", "removed"] as const;
const BADGE: Record<string, string> = {
  active: "bg-brand-100 text-brand-800",
  paused: "bg-slate-100 text-slate-600",
  draft: "bg-slate-100 text-slate-600",
  removed: "bg-red-100 text-red-800",
};

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const url = new URL(request.url);
  const q = readSearch(url);
  const status = url.searchParams.get("status") ?? "";
  const only = (STATUSES as readonly string[]).includes(status) ? status : null;
  const { data: listings } = await supabase.rpc("admin_search_listings", { search: q || null, only_status: only, max_rows: 100 });
  return data(
    { headerUser, roles, q, only, listings: (listings as ListingRow[] | null) ?? [] },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin", "moderator"]);
  const form = await request.formData();
  const intent = form.get("intent");
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id) || (intent !== "remove" && intent !== "restore")) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const { error } = await supabase.rpc("admin_set_listing_removed", {
    target_listing: id,
    remove: intent === "remove",
    reason: String(form.get("reason") ?? "").slice(0, 1000),
  });
  if (error) return data({ ok: false, message: adminErrorText(error.message) }, { status: 400, headers });
  return data({ ok: true, message: intent === "remove" ? "Listing removed. The seller was notified." : "Listing restored as paused — the seller can publish it again." }, { headers });
}

export default function AdminListings({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, q, only, listings } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/listings" title="Listings">
        <Form method="get" className="mt-4 flex flex-wrap gap-2">
          <label htmlFor="q" className="sr-only">Search listings</label>
          <input id="q" name="q" type="search" defaultValue={q} placeholder="Title or store name" className="w-64 rounded-full border border-brand-200 px-4 py-2 text-sm" />
          <label htmlFor="status" className="sr-only">Status</label>
          <select id="status" name="status" defaultValue={only ?? ""} className="rounded-full border border-brand-200 bg-white px-4 py-2 text-sm">
            <option value="">All statuses</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
          </select>
          <button className="rounded-full bg-gold-400 px-5 py-2 text-sm font-semibold text-ink">Search</button>
        </Form>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}
        <div className="mt-4 overflow-x-auto rounded-2xl border border-brand-100 bg-white">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-cream text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Listing</th><th className="px-4 py-3">Store</th><th className="px-4 py-3 text-right">Price</th><th className="px-4 py-3">Status</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-brand-50">
              {listings.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No listings found.</td></tr>}
              {listings.map((l) => {
                const visible = l.status === "active" && l.store_status === "active";
                return (
                  <tr key={l.id} className="align-top">
                    <td className="px-4 py-3">
                      {visible ? <a href={`/store/${l.store_slug}/${l.slug}`} className="font-semibold text-ink hover:text-brand-700">{l.title}</a> : <span className="font-semibold text-ink">{l.title}</span>}
                      <span className="block text-xs text-slate-500">{l.department}</span>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{l.store_name}{l.store_status !== "active" && <span className="ml-1 text-xs text-red-700">(suspended)</span>}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatMoney({ amountMinor: l.price_minor, currency: "ETB" })}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-3 py-1 text-xs font-semibold ${BADGE[l.status]}`}>{l.status}</span></td>
                    <td className="px-4 py-3 text-right">
                      {l.status === "removed" ? <ReasonAction intent="restore" id={l.id} label="Restore" /> : <ReasonAction intent="remove" id={l.id} label="Remove" danger />}
                    </td>
                  </tr>
                );
              })}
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
