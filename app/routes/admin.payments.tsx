import { useState } from "react";
import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/admin.payments";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { getPaymentSettings, readSettingsForm, savePaymentSettings, type SettingsFormErrors } from "../modules/payments/settings.server";
import { bpsToPercentText, canUsePlatformMode, LIMITS, parseBirr, parsePercent, percentOf } from "../modules/payments/settings";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Payments and fees — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Summary = Record<string, number>;
type Change = { created_at: string; actor_name: string; reason: string | null; details: { before?: Record<string, unknown>; after?: Record<string, unknown> } };

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const [settings, { data: summary }, { data: changes }] = await Promise.all([
    getPaymentSettings(supabase),
    supabase.rpc("admin_payment_summary"),
    supabase
      .from("admin_audit_log")
      .select("created_at, actor_name, reason, details")
      .eq("action", "payment_settings_changed")
      .order("created_at", { ascending: false })
      .limit(10),
  ]);
  return data(
    { headerUser, roles, settings, summary: (summary as Summary | null) ?? {}, changes: (changes as Change[] | null) ?? [] },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin"]);
  const { errors, values } = readSettingsForm(await request.formData());
  if (Object.keys(errors).length) return data({ ok: false, errors, message: "Please fix the fields marked in red." }, { status: 400, headers });
  const problem = await savePaymentSettings(supabase, values);
  if (problem) {
    const message = problem.includes("GATEWAY_NOT_CONFIGURED")
      ? "“Pay through Marzeneb” needs a connected payment gateway (Chapa, Stripe…). It isn't configured yet, so buyers keep paying sellers directly."
      : problem.includes("INVALID_SETTING") ? "One of the values is outside the allowed range." : adminErrorText(problem);
    return data({ ok: false, errors: {} as SettingsFormErrors, message }, { status: 400, headers });
  }
  return data({
    ok: true,
    errors: {} as SettingsFormErrors,
    message:
      values.mode === "direct"
        ? "Saved. New orders now use “pay each other”: buyers pay sellers' accounts directly. Existing orders are not changed."
        : "Saved. New orders are paid through Marzeneb with the fees shown. Existing orders are not changed.",
  }, { headers });
}

const fmtMode = (v: unknown) => (v === "direct" ? "Pay each other" : "Through Marzeneb");
const fmtBps = (v: unknown) => `${bpsToPercentText(Number(v ?? 0))}%`;
const birr = (minor: number) => formatMoney({ amountMinor: minor, currency: "ETB" });

export default function AdminPayments({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, settings, summary, changes } = loaderData;
  const errors: SettingsFormErrors = actionData?.errors ?? {};
  const busy = useNavigation().state === "submitting";
  const platformPossible = canUsePlatformMode(settings);
  const [mode, setMode] = useState(settings.mode);
  const [commission, setCommission] = useState(bpsToPercentText(settings.commissionBps));
  const [feePercent, setFeePercent] = useState(bpsToPercentText(settings.serviceFeeBps));
  const [feeFixed, setFeeFixed] = useState(String(settings.serviceFeeFixedMinor / 100));

  // Live example: what a 1,000-birr order looks like with these numbers
  const example = 100000;
  const cBps = parsePercent(commission, LIMITS.commissionBps) ?? 0;
  const fBps = parsePercent(feePercent, LIMITS.serviceFeeBps) ?? 0;
  const fFixed = parseBirr(feeFixed, LIMITS.serviceFeeFixedMinor) ?? 0;
  const exFee = percentOf(example, fBps) + fFixed;
  const exCommission = percentOf(example, cBps);
  const n = (k: string) => Number(summary[k] ?? 0);

  const input = (bad?: string) =>
    `mt-1 w-full rounded-xl border bg-white px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100 ${bad ? "border-red-400" : "border-brand-200"}`;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/payments" title="Payments and fees">
        <p className="mt-2 max-w-3xl text-sm text-slate-600">
          Choose how buyers pay. The change applies to <strong>new orders only</strong> — orders already placed keep the way
          and the fees they were placed with. Every change is saved in the audit log.
        </p>

        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>
            {actionData.message}
          </p>
        )}

        <div className="mt-4 grid gap-4 sm:grid-cols-4">
          <div className="rounded-2xl bg-white p-5 ring-1 ring-brand-100">
            <p className="text-sm text-slate-600">Right now</p>
            <p className="mt-1 text-xl font-bold text-ink">{settings.mode === "direct" ? "🤝 Pay each other" : "🏦 Through Marzeneb"}</p>
          </div>
          <div className="rounded-2xl bg-white p-5 ring-1 ring-brand-100">
            <p className="text-3xl font-bold text-ink">{birr(n("commission_30d_minor") + n("service_fees_30d_minor"))}</p>
            <p className="mt-1 text-sm text-slate-600">Commission + service fees, last 30 days{settings.testPayments ? " (test money)" : ""}</p>
          </div>
          <div className="rounded-2xl bg-white p-5 ring-1 ring-brand-100">
            <p className="text-3xl font-bold text-ink">{n("platform_orders_30d")} / {n("direct_orders_30d")}</p>
            <p className="mt-1 text-sm text-slate-600">Paid orders, last 30 days: through Marzeneb / paid each other</p>
          </div>
          <div className="rounded-2xl bg-white p-5 ring-1 ring-brand-100">
            <p className={`text-3xl font-bold ${n("stores_without_account") > 0 ? "text-gold-800" : "text-ink"}`}>{n("stores_without_account")}</p>
            <p className="mt-1 text-sm text-slate-600">Active stores with no payment account (buyers can't pay them in “pay each other”)</p>
          </div>
        </div>

        <p className={`mt-6 max-w-3xl rounded-xl p-4 text-sm ${settings.gateway ? "bg-brand-50 text-brand-800" : settings.testPayments ? "bg-gold-50 text-gold-900" : "bg-slate-100 text-slate-700"}`}>
          {settings.gateway
            ? `✅ Payment gateway connected: ${settings.gateway}.`
            : settings.testPayments
              ? "🧪 TEST database: payments are simulated. Never switch this on for the live site."
              : "💳 Payment gateway: not configured. Buyers pay sellers directly (“pay each other”). “Pay through Marzeneb” becomes available once a gateway such as Chapa is connected."}
        </p>

        <Form method="post" className="mt-4 max-w-3xl space-y-6 rounded-2xl border border-brand-100 bg-white p-6" noValidate>
          <fieldset>
            <legend className="font-semibold text-ink">How do buyers pay?</legend>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {([
                ["direct", "🤝 Pay each other (free)", "Buyers send money to the seller's telebirr, CBE or other account shown on their order, then type the transaction number. The seller confirms. Marzeneb takes no commission or fee and never holds the money."],
                ["platform", "🏦 Pay through Marzeneb", platformPossible
                  ? `Buyers pay Marzeneb at checkout${settings.testPayments ? " (simulated on this test database)" : ""}. You can charge sellers a commission and buyers a service fee.`
                  : "Not available: no payment gateway is configured yet."],
              ] as const).map(([value, title, text]) => (
                <label key={value} className={`rounded-2xl border p-4 ${value === "platform" && !platformPossible ? "cursor-not-allowed opacity-60" : "cursor-pointer"} ${mode === value ? "border-brand-700 bg-brand-50 ring-1 ring-brand-700" : "border-brand-100 hover:border-brand-300"}`}>
                  <span className="flex items-center gap-2 font-semibold text-ink">
                    <input type="radio" name="mode" value={value} checked={mode === value} disabled={value === "platform" && !platformPossible} onChange={() => setMode(value)} />
                    {title}
                  </span>
                  <span className="mt-2 block text-sm text-slate-600">{text}</span>
                </label>
              ))}
            </div>
            {errors.mode && <p className="mt-1 text-sm text-red-700">{errors.mode}</p>}
          </fieldset>

          <fieldset className={mode === "direct" ? "opacity-60" : ""}>
            <legend className="font-semibold text-ink">Fees (only when buyers pay through Marzeneb)</legend>
            {mode === "direct" && <p className="mt-1 text-xs text-slate-500">Not charged in “pay each other” mode. They are kept for when you switch back.</p>}
            <div className="mt-3 grid gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="commission" className="block text-sm font-medium text-ink">Commission from sellers (%)</label>
                <input id="commission" name="commission" inputMode="decimal" value={commission} onChange={(e) => setCommission(e.currentTarget.value)} className={input(errors.commission)} />
                <p className="mt-1 text-xs text-slate-500">0 – {LIMITS.commissionBps / 100}%. Taken from what the seller receives.</p>
                {errors.commission && <p className="mt-1 text-xs text-red-700">{errors.commission}</p>}
              </div>
              <div>
                <label htmlFor="feePercent" className="block text-sm font-medium text-ink">Buyer service fee (%)</label>
                <input id="feePercent" name="feePercent" inputMode="decimal" value={feePercent} onChange={(e) => setFeePercent(e.currentTarget.value)} className={input(errors.feePercent)} />
                <p className="mt-1 text-xs text-slate-500">0 – {LIMITS.serviceFeeBps / 100}% of the order, added at checkout.</p>
                {errors.feePercent && <p className="mt-1 text-xs text-red-700">{errors.feePercent}</p>}
              </div>
              <div>
                <label htmlFor="feeFixed" className="block text-sm font-medium text-ink">+ Fixed service fee (birr)</label>
                <input id="feeFixed" name="feeFixed" inputMode="decimal" value={feeFixed} onChange={(e) => setFeeFixed(e.currentTarget.value)} className={input(errors.feeFixed)} />
                <p className="mt-1 text-xs text-slate-500">0 – {LIMITS.serviceFeeFixedMinor / 100} birr per order.</p>
                {errors.feeFixed && <p className="mt-1 text-xs text-red-700">{errors.feeFixed}</p>}
              </div>
            </div>
            {mode === "platform" && (
              <p className="mt-4 rounded-xl bg-cream p-3 text-sm text-slate-700">
                Example — a {birr(example)} order: the buyer pays <strong>{birr(example + exFee)}</strong> (service fee {birr(exFee)}),
                the seller receives <strong>{birr(example - exCommission)}</strong> (commission {birr(exCommission)}),
                Marzeneb earns <strong>{birr(exFee + exCommission)}</strong>.
              </p>
            )}
          </fieldset>

          <div>
            <label htmlFor="reason" className="block text-sm font-medium text-ink">Reason for the change</label>
            <textarea id="reason" name="reason" rows={2} maxLength={1000} placeholder="e.g. Launch month: free marketplace" className={input(errors.reason)} />
            {errors.reason && <p className="mt-1 text-xs text-red-700">{errors.reason}</p>}
          </div>

          <button disabled={busy} className="rounded-full bg-brand-700 px-6 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
            {busy ? "Saving…" : "Save payment settings"}
          </button>
        </Form>

        <section className="mt-8 max-w-3xl">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500">Recent changes</h2>
          {changes.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">No changes yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-brand-50 rounded-2xl border border-brand-100 bg-white text-sm">
              {changes.map((c, i) => (
                <li key={i} className="px-4 py-3">
                  <p className="font-semibold text-ink">
                    {fmtMode(c.details.after?.mode)} · commission {fmtBps(c.details.after?.commission_bps)} · fee {fmtBps(c.details.after?.service_fee_bps)} + {birr(Number(c.details.after?.service_fee_fixed_minor ?? 0))}
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatDateTime(c.created_at)} · {c.actor_name} · was: {fmtMode(c.details.before?.mode)}, {fmtBps(c.details.before?.commission_bps)}, {fmtBps(c.details.before?.service_fee_bps)} + {birr(Number(c.details.before?.service_fee_fixed_minor ?? 0))}
                  </p>
                  {c.reason && <p className="mt-1 text-slate-600">“{c.reason}”</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
