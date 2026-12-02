import { data } from "react-router";
import type { Route } from "./+types/admin.referrals";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { formatDateTime } from "../lib/format";
import { formatMoney } from "../lib/money";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Referrals — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Voucher = { id: string; owner: "inviter" | "friend"; status: string; amount_minor: number };
type Row = {
  referral_id: string; created_at: string; status: string;
  inviter_id: string; inviter_name: string | null; inviter_email: string; inviter_total_invites: number;
  friend_name: string | null; friend_email: string; first_order_total_minor: number | null; vouchers: Voucher[];
};
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const { data: rows } = await supabase.rpc("admin_list_referrals", { max_rows: 200 });
  return data(
    { headerUser, roles, rows: (rows as Row[] | null) ?? [] },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin"]);
  const form = await request.formData();
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id) || form.get("intent") !== "cancel") return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const { error } = await supabase.rpc("admin_cancel_voucher", { target_voucher: id, reason: String(form.get("reason") ?? "").slice(0, 1000) });
  if (error) {
    const msg = error.message.includes("VOUCHER_NOT_CANCELLABLE") ? "Only unused rewards can be cancelled (this one is used or in an unpaid order)." : adminErrorText(error.message);
    return data({ ok: false, message: msg }, { status: 400, headers });
  }
  return data({ ok: true, message: "Reward cancelled. The person was notified." }, { headers });
}

const V_BADGE: Record<string, string> = {
  available: "bg-brand-100 text-brand-800",
  reserved: "bg-gold-100 text-gold-900",
  used: "bg-slate-100 text-slate-600",
  cancelled: "bg-red-100 text-red-800",
};

export default function AdminReferrals({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, rows } = loaderData;
  // Same inviter many times = worth a closer look
  const heavy = new Set(rows.filter((r) => r.inviter_total_invites >= 5).map((r) => r.inviter_id));
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/referrals" title="Referrals and rewards">
        <p className="mt-2 text-sm text-slate-600">
          Look for warning signs: many invites from one person, similar emails, tiny first orders just above 300 birr. Cancel rewards that look fake.
        </p>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}
        <div className="mt-4 overflow-x-auto rounded-2xl border border-brand-100 bg-white">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-cream text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Inviter</th><th className="px-4 py-3">Friend</th><th className="px-4 py-3">First order</th><th className="px-4 py-3">Rewards</th></tr>
            </thead>
            <tbody className="divide-y divide-brand-50">
              {rows.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-500">No referrals yet.</td></tr>}
              {rows.map((r) => (
                <tr key={r.referral_id} className="align-top">
                  <td className="px-4 py-3">
                    <span className="font-semibold text-ink">{r.inviter_name ?? "—"}</span>
                    <span className="block break-all text-xs text-slate-500">{r.inviter_email}</span>
                    <span className={`text-xs ${heavy.has(r.inviter_id) ? "font-bold text-red-700" : "text-slate-500"}`}>{r.inviter_total_invites} invite{r.inviter_total_invites === 1 ? "" : "s"}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-semibold text-ink">{r.friend_name ?? "—"}</span>
                    <span className="block break-all text-xs text-slate-500">{r.friend_email}</span>
                    <span className="text-xs text-slate-500">joined {formatDateTime(r.created_at)}</span>
                  </td>
                  <td className="px-4 py-3 text-slate-700">{r.first_order_total_minor !== null ? formatMoney({ amountMinor: r.first_order_total_minor, currency: "ETB" }) : <span className="text-slate-400">not yet</span>}</td>
                  <td className="space-y-2 px-4 py-3">
                    {r.vouchers.length === 0 && <span className="text-xs text-slate-400">none</span>}
                    {r.vouchers.map((v) => (
                      <div key={v.id} className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-slate-600">{v.owner === "inviter" ? "Inviter" : "Friend"} · {formatMoney({ amountMinor: v.amount_minor, currency: "ETB" })}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${V_BADGE[v.status] ?? ""}`}>{v.status}</span>
                        {v.status === "available" && <ReasonAction intent="cancel" id={v.id} label="Cancel" danger placeholder="Why (sent to the person)" />}
                      </div>
                    ))}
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
