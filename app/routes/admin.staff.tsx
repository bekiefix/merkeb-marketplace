import { data, Form } from "react-router";
import type { Route } from "./+types/admin.staff";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, readSearch, requireStaff } from "../modules/admin/admin.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Staff roles — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type UserRow = { id: string; display_name: string; email: string | null; roles: string[] };
const GIVABLE = [
  { role: "designer", label: "🎨 Designer", help: "Colours, logo, menu, footer, home page, slides; approves banner pictures" },
  { role: "moderator", label: "🛡️ Moderator", help: "Reviews listings, reports, photos, verifications" },
  { role: "support", label: "🛟 Support", help: "Answers help tickets and disputes" },
] as const;

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const q = readSearch(new URL(request.url));
  const { data: users } = await supabase.rpc("admin_search_users", { search: q || null, max_rows: q ? 30 : 200 });
  const list = (users as UserRow[] | null) ?? [];
  return data(
    { headerUser, roles, q, users: q ? list : list.filter((u) => u.roles.length > 0) },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin"]);
  const form = await request.formData();
  const { error } = await supabase.rpc("admin_set_staff_role", {
    target_user: String(form.get("id") ?? ""),
    role_name: String(form.get("role") ?? ""),
    give: form.get("give") === "1",
    reason: String(form.get("reason") ?? ""),
  });
  if (error) return data({ error: adminErrorText(error.message), ok: null }, { status: 400, headers });
  return data({ error: null, ok: "Role updated. It works from their next page load." }, { headers });
}

export default function AdminStaff({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, q, users } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/staff" title="Staff roles">
        <p className="mt-2 max-w-3xl text-slate-600">
          Give people a staff role. Only give roles to people you trust — every change is saved in the audit log.
          The admin role itself can only be given in the Supabase SQL Editor.
        </p>
        <ul className="mt-3 space-y-1 text-sm text-slate-600">
          {GIVABLE.map((g) => <li key={g.role}><strong>{g.label}</strong> — {g.help}</li>)}
        </ul>
        {actionData?.error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.error}</p>}
        {actionData?.ok && <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ {actionData.ok}</p>}

        <Form method="get" className="mt-6 flex max-w-lg gap-2">
          <label htmlFor="staff-q" className="sr-only">Find a person</label>
          <input id="staff-q" name="q" defaultValue={q} placeholder="Find a person by name, email or phone" className="flex-1 rounded-full border border-slate-300 px-4 py-2 text-sm" />
          <button className="rounded-full bg-brand-700 px-5 text-sm font-semibold text-white">Find</button>
        </Form>
        <p className="mt-2 text-sm text-slate-500">{q ? `Results for “${q}”` : "Current staff"}</p>

        <ul className="mt-3 space-y-3">
          {users.map((u) => (
            <li key={u.id} className="rounded-2xl bg-white p-4 ring-1 ring-brand-100">
              <p className="font-semibold text-ink">{u.display_name} <span className="text-sm font-normal text-slate-500">{u.email}</span></p>
              <p className="text-xs text-slate-500">Roles: {u.roles.length ? u.roles.join(", ") : "none"}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {GIVABLE.map((g) => {
                  const has = u.roles.includes(g.role);
                  return (
                    <details key={g.role} className="inline-block">
                      <summary className={`cursor-pointer list-none rounded-full px-3 py-1.5 text-xs font-semibold ${has ? "border border-red-300 text-red-700" : "border border-brand-300 text-brand-800"}`}>
                        {has ? `Remove ${g.label}` : `Make ${g.label}`}
                      </summary>
                      <Form method="post" className="mt-2 w-64 rounded-xl bg-cream p-3 ring-1 ring-brand-100">
                        <input type="hidden" name="id" value={u.id} />
                        <input type="hidden" name="role" value={g.role} />
                        <input type="hidden" name="give" value={has ? "0" : "1"} />
                        <textarea name="reason" required minLength={5} rows={2} placeholder="Reason (audit log)" className="w-full rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                        <button className="mt-2 w-full rounded-full bg-brand-700 py-1.5 text-xs font-semibold text-white">Confirm</button>
                      </Form>
                    </details>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      </AdminShell>
    </div>
  );
}
