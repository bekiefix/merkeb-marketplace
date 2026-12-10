import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/admin.affiliates";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { getProgram } from "../modules/affiliates/affiliates.server";
import { affiliateErrorText, PAYOUT_METHODS } from "../modules/affiliates/affiliates";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Affiliates — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

const FILTERS = ["pending", "approved", "suspended", "rejected"] as const;
const UUID = /^[0-9a-f-]{36}$/i;

type AffRow = {
  user_id: string; handle: string; display_name: string; bio: string | null; socials: string; payout_method: string; payout_provider_name: string | null;
  payout_account_name: string; payout_account_number: string; status: string; status_reason: string | null; visits: number; created_at: string;
};
type Payout = {
  affiliate_id: string; handle: string; display_name: string; payout_method: string; payout_provider_name: string | null;
  payout_account_name: string; payout_account_number: string; sales: number; amount_minor: number; oldest: string;
};

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, supabase, headers } = await requireStaff(request, ["admin"]);
  const asked = new URL(request.url).searchParams.get("status") ?? "pending";
  const status = (FILTERS as readonly string[]).includes(asked) ? asked : "pending";
  const [program, { data: rows }, { data: payouts }] = await Promise.all([
    getProgram(supabase),
    supabase.from("affiliates").select("*").eq("status", status).order("created_at").limit(100),
    supabase.rpc("admin_affiliate_payouts"),
  ]);
  return data(
    { roles, status, program, affiliates: (rows as AffRow[] | null) ?? [], payouts: (payouts as Payout[] | null) ?? [] },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin"]);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const reason = String(form.get("reason") ?? "").slice(0, 1000);
  const done = (error: { message: string } | null, ok: string) =>
    error
      ? data({ ok: false, message: affiliateErrorText(error.message) || adminErrorText(error.message) }, { status: 400, headers })
      : data({ ok: true, message: ok }, { headers });

  if (intent === "settings") {
    const days = Number(form.get("days"));
    const maxPercent = Number(form.get("maxPercent"));
    const { error } = await supabase.rpc("admin_update_affiliate_settings", {
      turn_on: form.get("enabled") === "on", days: Number.isFinite(days) ? Math.round(days) : 7,
      max_bps: Number.isFinite(maxPercent) ? Math.round(maxPercent * 100) : 5000, reason,
    });
    return done(error, "Affiliate settings saved.");
  }
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  if (intent === "approved" || intent === "rejected" || intent === "suspended") {
    const { error } = await supabase.rpc("admin_review_affiliate", { target_user: id, new_status: intent, reason });
    return done(error, "Saved. The person was notified.");
  }
  if (intent === "pay") {
    const { data: total, error } = await supabase.rpc("admin_mark_affiliate_paid", {
      target_affiliate: id, reference: String(form.get("reference") ?? "").trim(), reason,
    });
    return done(error, `Recorded: ${formatMoney({ amountMinor: Number(total ?? 0), currency: "ETB" })} paid. The affiliate was notified.`);
  }
  return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
}

const birr = (m: number) => formatMoney({ amountMinor: Number(m), currency: "ETB" });
const method = (m: string, provider: string | null) => (m === "bank" ? provider ?? "Bank" : PAYOUT_METHODS.find((x) => x.id === m)?.label ?? m);
const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

export default function AdminAffiliates({ loaderData, actionData }: Route.ComponentProps) {
  const { roles, status, program, affiliates, payouts } = loaderData;
  const busy = useNavigation().state === "submitting";
  return (
    <AdminShell roles={roles} active="/admin/affiliates" title="Affiliate marketers">
      {!program.ready && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">Run migration 0045 first (Supabase → SQL Editor).</p>}
      {actionData?.message && (
        <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
      )}

      <section className="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-lg font-bold text-ink">Program switch</h2>
        <p className="mt-1 text-sm text-slate-600">
          Status: <b className={program.live ? "text-green-700" : "text-red-700"}>{program.live ? "ON — working" : "OFF"}</b>
          {program.enabled && !program.platformPayments && " — switched on, but it only works when buyers pay through Marzeneb (Payments & fees → platform mode with test payments or a gateway)."}
        </p>
        <Form method="post" className="mt-4 grid gap-4 sm:grid-cols-2">
          <input type="hidden" name="intent" value="settings" />
          <label className="flex items-center gap-2 text-sm font-semibold text-ink sm:col-span-2">
            <input type="checkbox" name="enabled" defaultChecked={program.enabled} className="h-5 w-5 accent-brand-700" />
            Affiliate program on (turn off any time for testing — affiliate videos hide and new sales stop earning)
          </label>
          <label className="block text-sm font-semibold text-ink">Days a visit counts (1–30)
            <input name="days" type="number" min={1} max={30} defaultValue={program.attributionDays} className={field} />
          </label>
          <label className="block text-sm font-semibold text-ink">Highest percent sellers may offer
            <input name="maxPercent" type="number" min={1} max={90} step="0.5" defaultValue={program.maxPercentBps / 100} className={field} />
          </label>
          <label className="block text-sm font-semibold text-ink sm:col-span-2">Reason (saved in the audit log)
            <input name="reason" required minLength={5} maxLength={300} placeholder="e.g. Testing affiliates with test payments" className={field} />
          </label>
          <button disabled={busy} className="justify-self-start rounded-full bg-brand-700 px-6 py-2 font-semibold text-white disabled:opacity-50">Save</button>
        </Form>
      </section>

      <section className="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-lg font-bold text-ink">💸 Commission to pay ({payouts.length})</h2>
        <p className="mt-1 text-sm text-slate-600">
          Only sales whose order is completed, with no refund and no open dispute. Send the money by telebirr or bank yourself, then record the transaction number here.
          Keep the same amount from the seller's payout (the seller sees it on their Affiliates page).
        </p>
        {payouts.length === 0 ? (
          <p className="mt-4 rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">Nothing to pay right now.</p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100">
            {payouts.map((p) => (
              <li key={p.affiliate_id} className="flex flex-wrap items-start gap-4 py-4 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-ink">@{p.handle} · {p.display_name}</p>
                  <p className="text-slate-600">{method(p.payout_method, p.payout_provider_name)} <span dir="ltr" className="font-mono">{p.payout_account_number}</span> ({p.payout_account_name})</p>
                  <p className="text-xs text-slate-500">{Number(p.sales)} sales · oldest {formatDateTime(p.oldest)}</p>
                </div>
                <p className="text-xl font-bold text-ink">{birr(p.amount_minor)}</p>
                <Form method="post" className="flex w-full flex-wrap gap-2 sm:w-auto">
                  <input type="hidden" name="intent" value="pay" />
                  <input type="hidden" name="id" value={p.affiliate_id} />
                  <input name="reference" required maxLength={120} placeholder="Transaction number" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
                  <input name="reason" required minLength={5} placeholder="Note, e.g. Paid by telebirr" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
                  <button disabled={busy} className="rounded-full bg-green-700 px-4 py-1.5 text-sm font-semibold text-white">Mark paid</button>
                </Form>
              </li>
            ))}
          </ul>
        )}
      </section>

      <nav className="mt-8 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <a key={f} href={`/admin/affiliates?status=${f}`} aria-current={status === f ? "page" : undefined}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold capitalize ${status === f ? "bg-ink text-white" : "bg-white text-slate-700 ring-1 ring-brand-100"}`}>{f}</a>
        ))}
      </nav>
      {affiliates.length === 0 && <p className="mt-4 rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center text-sm text-slate-500">No {status} affiliates.</p>}
      <div className="mt-4 space-y-3">
        {affiliates.map((a) => (
          <article key={a.user_id} className="rounded-2xl bg-white p-5 text-sm shadow-sm ring-1 ring-slate-200">
            <p className="text-lg font-bold text-ink">@{a.handle} · {a.display_name}</p>
            {a.bio && <p className="text-slate-600">{a.bio}</p>}
            <p className="mt-2 font-semibold text-ink">Social accounts (check that they are real and theirs):</p>
            <ul className="list-inside list-disc text-slate-700">
              {a.socials.split(/\s+/).filter(Boolean).slice(0, 10).map((s) => (
                <li key={s} className="truncate">{/^https:\/\//.test(s) ? <a href={s} target="_blank" rel="noopener noreferrer nofollow" className="text-brand-700 underline">{s}</a> : s}</li>
              ))}
            </ul>
            <p className="mt-2 text-slate-600">Payout: {method(a.payout_method, a.payout_provider_name)} <span dir="ltr" className="font-mono">{a.payout_account_number}</span> ({a.payout_account_name})</p>
            <p className="text-xs text-slate-500">Applied {formatDateTime(a.created_at)} · {a.visits} page visits</p>
            {a.status_reason && <p className="mt-1 text-slate-500">Last decision: “{a.status_reason}”</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              {a.status !== "approved" && <ReasonAction intent="approved" id={a.user_id} label={a.status === "suspended" ? "Restore" : "Approve"} placeholder="e.g. Real TikTok account with followers" />}
              {a.status === "pending" && <ReasonAction intent="rejected" id={a.user_id} label="Reject" danger placeholder="What must they fix? (sent to them)" />}
              {a.status === "approved" && <ReasonAction intent="suspended" id={a.user_id} label="Suspend" danger placeholder="Why (sent to them)" />}
              <a href={`/a/${a.handle}`} className="rounded-full px-3 py-1.5 text-xs font-semibold text-brand-700 ring-1 ring-brand-200">Public page</a>
            </div>
          </article>
        ))}
      </div>
    </AdminShell>
  );
}
