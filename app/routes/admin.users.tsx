import { data, Form } from "react-router";
import type { Route } from "./+types/admin.users";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, readSearch, requireStaff } from "../modules/admin/admin.server";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Users — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type UserRow = {
  id: string; display_name: string | null; email: string; phone: string | null; created_at: string;
  suspended_at: string | null; suspended_reason: string | null; roles: string[];
  store_id: string | null; store_name: string | null; store_slug: string | null; paid_orders: number;
};
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const url = new URL(request.url);
  const q = readSearch(url);
  const { data: users } = await supabase.rpc("admin_search_users", { search: q || null, max_rows: 100 });
  return data(
    { headerUser, roles, q, users: (users as UserRow[] | null) ?? [] },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin"]);
  const form = await request.formData();
  const intent = form.get("intent");
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id) || (intent !== "suspend" && intent !== "unsuspend")) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const { error } = await supabase.rpc("admin_set_user_suspended", {
    target_user: id,
    suspend: intent === "suspend",
    reason: String(form.get("reason") ?? "").slice(0, 1000),
  });
  if (error) return data({ ok: false, message: adminErrorText(error.message) }, { status: 400, headers });
  return data({ ok: true, message: intent === "suspend" ? "Account suspended. Their store is hidden too." : "Account restored." }, { headers });
}

export default function AdminUsers({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, q, users } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/users" title="Users">
        <Form method="get" className="mt-4 flex max-w-lg gap-2">
          <label htmlFor="q" className="sr-only">Search users</label>
          <input id="q" name="q" type="search" defaultValue={q} placeholder="Name, email, phone or store" className="w-full rounded-full border border-brand-200 px-4 py-2 text-sm" />
          <button className="rounded-full bg-gold-400 px-5 py-2 text-sm font-semibold text-ink">Search</button>
        </Form>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}
        <div className="mt-4 overflow-x-auto rounded-2xl border border-brand-100 bg-white">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="bg-cream text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Person</th><th className="px-4 py-3">Store</th><th className="px-4 py-3">Joined</th><th className="px-4 py-3 text-right">Paid orders</th><th className="px-4 py-3">Status</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-brand-50">
              {users.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No users found.</td></tr>}
              {users.map((u) => (
                <tr key={u.id} className="align-top">
                  <td className="px-4 py-3">
                    <span className="font-semibold text-ink">{u.display_name ?? "—"}</span>
                    {u.roles.length > 0 && <span className="ml-2 rounded-full bg-gold-100 px-2 py-0.5 text-[11px] font-semibold text-gold-900">{u.roles.join(", ")}</span>}
                    <span className="block break-all text-xs text-slate-500">{u.email}{u.phone ? ` · ${u.phone}` : ""}</span>
                  </td>
                  <td className="px-4 py-3">{u.store_slug ? <a href={`/store/${u.store_slug}`} className="text-brand-700 hover:underline">{u.store_name}</a> : <span className="text-slate-400">—</span>}</td>
                  <td className="px-4 py-3 text-xs text-slate-600">{formatDateTime(u.created_at)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{u.paid_orders}</td>
                  <td className="px-4 py-3">
                    {u.suspended_at ? (
                      <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-800" title={u.suspended_reason ?? ""}>Suspended</span>
                    ) : (
                      <span className="rounded-full bg-brand-100 px-3 py-1 text-xs font-semibold text-brand-800">Active</span>
                    )}
                    {u.suspended_reason && <span className="mt-1 block max-w-[220px] text-xs text-slate-500">{u.suspended_reason}</span>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {u.roles.length === 0 &&
                      (u.suspended_at ? (
                        <ReasonAction intent="unsuspend" id={u.id} label="Restore" />
                      ) : (
                        <ReasonAction intent="suspend" id={u.id} label="Suspend" danger />
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">Suspended people can still sign in and contact support, but can't buy, sell, message or review. Their store is hidden.</p>
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
