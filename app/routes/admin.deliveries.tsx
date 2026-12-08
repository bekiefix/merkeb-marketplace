import { useState } from "react";
import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/admin.deliveries";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { MapView, useAutoRefresh, type MapPoint } from "../components/DeliveryMap";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import {
  DELIVERY_COLUMNS,
  getDeliverySettings,
  normalizeDelivery,
  readDeliverySettingsForm,
  type DeliveryRow,
  type DeliverySettingsErrors,
} from "../modules/delivery/delivery.server";
import { COURIER_STATUS_LABEL, deliveryFeeMinor, DELIVERY_LIMITS } from "../modules/delivery/delivery";
import { parseBirr } from "../modules/payments/settings";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Deliveries — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Row = DeliveryRow & { stores: { name: string } | null; seller_orders: { order_number: string } | null };
const UUID = /^[0-9a-f-]{36}$/i;
type Payout = {
  courier_id: string; full_name: string; phone: string; payout_method: string; payout_provider_name: string | null;
  payout_account_name: string; payout_account_number: string; deliveries: number; fees_minor: number; tips_minor: number; oldest: string;
};

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const [settings, { data: rows }] = await Promise.all([
    getDeliverySettings(supabase),
    supabase
      .from("deliveries")
      .select(`${DELIVERY_COLUMNS}, stores(name), seller_orders(order_number)`)
      .in("status", ["open", "accepted", "picked_up", "arrived", "delivered"])
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  const list = ((rows as Row[] | null) ?? []).map((r) => ({ ...normalizeDelivery(r), store: r.stores?.name ?? "Store", number: r.seller_orders?.order_number ?? `#${r.id.slice(0, 8)}` }));
  const ids = [...new Set(list.map((d) => d.courier_id).filter(Boolean))] as string[];
  const { data: couriers } = ids.length
    ? await supabase.from("couriers").select("user_id, full_name, phone").in("user_id", ids)
    : { data: [] };
  // Online delivery fees and tips Marzeneb must pass on to couriers (admins only)
  const { data: payouts } = roles.includes("admin") ? await supabase.rpc("admin_courier_payouts") : { data: [] };
  const names = Object.fromEntries(((couriers as { user_id: string; full_name: string; phone: string }[] | null) ?? []).map((c) => [c.user_id, c]));
  return data(
    {
      headerUser, roles, settings, deliveries: list.map((d) => ({ ...d, courier: d.courier_id ? names[d.courier_id] ?? null : null })),
      payouts: ((payouts as Payout[] | null) ?? []).map((p) => ({ ...p, deliveries: Number(p.deliveries), fees_minor: Number(p.fees_minor), tips_minor: Number(p.tips_minor) })),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "reopen") {
    const { supabase, headers } = await requireStaff(request, ["admin", "moderator"]);
    const id = String(form.get("id") ?? "");
    if (!UUID.test(id)) return data({ ok: false, message: "Unknown delivery.", errors: {} as DeliverySettingsErrors }, { status: 400, headers });
    const { error } = await supabase.rpc("staff_reopen_delivery", { target_delivery: id, reason: String(form.get("reason") ?? "").slice(0, 1000) });
    return data(
      error
        ? { ok: false, message: error.message.includes("NOT_NOW") ? "Only accepted jobs (not yet picked up) can be reopened." : adminErrorText(error.message), errors: {} as DeliverySettingsErrors }
        : { ok: true, message: "The job is open again for other couriers.", errors: {} as DeliverySettingsErrors },
      { headers },
    );
  }
  const { supabase, headers } = await requireStaff(request, ["admin"]);
  if (intent === "payout") {
    const id = String(form.get("id") ?? "");
    const ref = String(form.get("reference") ?? "").trim().slice(0, 120);
    const reason = String(form.get("reason") ?? "").trim().slice(0, 1000);
    if (!UUID.test(id) || !ref) return data({ ok: false, message: "Enter the transfer reference.", errors: {} as DeliverySettingsErrors }, { status: 400, headers });
    const { data: total, error } = await supabase.rpc("admin_mark_courier_paid", { target_courier: id, reference: ref, reason: reason || `Paid out, reference ${ref}` });
    return data(
      error ? { ok: false, message: error.message.includes("NOTHING_OWED") ? "Nothing is owed to this courier any more." : adminErrorText(error.message), errors: {} as DeliverySettingsErrors }
        : { ok: true, message: `Marked as paid: ${formatMoney({ amountMinor: Number(total), currency: "ETB" })}. The courier was notified.`, errors: {} as DeliverySettingsErrors },
      { headers },
    );
  }
  const { errors, values } = readDeliverySettingsForm(form);
  if (Object.keys(errors).length) return data({ ok: false, message: "Please fix the fields marked in red.", errors }, { status: 400, headers });
  const { error } = await supabase.rpc("admin_update_delivery_settings", {
    enabled: values.enabled, base_fee: values.baseFeeMinor, per_km: values.perKmMinor, max_km: values.maxKm, reason: values.reason,
  });
  if (error) return data({ ok: false, message: adminErrorText(error.message), errors: {} as DeliverySettingsErrors }, { status: 400, headers });
  return data({ ok: true, message: values.enabled ? "Saved. Buyers can choose a Marzeneb courier for new orders." : "Saved. Courier delivery is off for new orders.", errors: {} as DeliverySettingsErrors }, { headers });
}

export default function AdminDeliveries({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, settings, deliveries, payouts } = loaderData;
  const isAdmin = roles.includes("admin");
  const errors: DeliverySettingsErrors = actionData?.errors ?? {};
  const busy = useNavigation().state === "submitting";
  const [base, setBase] = useState(String(settings.baseFeeMinor / 100));
  const [perKm, setPerKm] = useState(String(settings.perKmMinor / 100));
  useAutoRefresh(deliveries.some((d) => ["accepted", "picked_up", "arrived"].includes(d.status)), 15000);
  const money = (m: number) => formatMoney({ amountMinor: m, currency: "ETB" });
  const example = deliveryFeeMinor(5, {
    ...settings,
    baseFeeMinor: parseBirr(base, DELIVERY_LIMITS.baseFeeMinor) ?? 0,
    perKmMinor: parseBirr(perKm, DELIVERY_LIMITS.perKmMinor) ?? 0,
  });
  const points: MapPoint[] = deliveries.flatMap((d): MapPoint[] =>
    d.last_lat !== null && d.last_lng !== null && ["accepted", "picked_up", "arrived"].includes(d.status)
      ? [{ lat: d.last_lat, lng: d.last_lng, kind: "courier" as const, label: `${d.courier?.full_name ?? "Courier"} · ${d.number}` }]
      : [{ lat: d.pickup_lat, lng: d.pickup_lng, kind: "pickup" as const, label: `${d.store} · ${d.number}` }],
  );
  const input = (bad?: string) => `mt-1 w-full rounded-xl border bg-white px-4 py-2.5 text-sm ${bad ? "border-red-400" : "border-brand-200"}`;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/deliveries" title="Deliveries">
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}

        <Form method="post" className="mt-4 max-w-3xl space-y-4 rounded-2xl border border-brand-100 bg-white p-6" noValidate>
          <fieldset disabled={!isAdmin} className="space-y-4">
            <legend className="font-semibold text-ink">Courier delivery fee {isAdmin ? "" : "(only admins can change this)"}</legend>
            <label className="flex items-center gap-3 text-sm font-semibold text-ink">
              <input type="checkbox" name="enabled" defaultChecked={settings.enabled} className="h-5 w-5" />
              Buyers can choose a Marzeneb courier at checkout
            </label>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="baseFee" className="block text-sm font-medium text-ink">Base fee (birr)</label>
                <input id="baseFee" name="baseFee" inputMode="decimal" value={base} onChange={(e) => setBase(e.currentTarget.value)} className={input(errors.baseFee)} />
                {errors.baseFee && <p className="mt-1 text-xs text-red-700">{errors.baseFee}</p>}
              </div>
              <div>
                <label htmlFor="perKm" className="block text-sm font-medium text-ink">+ per km (birr)</label>
                <input id="perKm" name="perKm" inputMode="decimal" value={perKm} onChange={(e) => setPerKm(e.currentTarget.value)} className={input(errors.perKm)} />
                {errors.perKm && <p className="mt-1 text-xs text-red-700">{errors.perKm}</p>}
              </div>
              <div>
                <label htmlFor="maxKm" className="block text-sm font-medium text-ink">Longest trip (km)</label>
                <input id="maxKm" name="maxKm" inputMode="numeric" defaultValue={settings.maxKm} className={input(errors.maxKm)} />
                {errors.maxKm && <p className="mt-1 text-xs text-red-700">{errors.maxKm}</p>}
              </div>
            </div>
            <p className="rounded-xl bg-cream p-3 text-sm text-slate-700">
              Example: a 5 km trip (straight line) costs the buyer <strong>{money(example)}</strong>. The buyer pays it to the courier on arrival — Marzeneb doesn't take a share.
            </p>
            <div>
              <label htmlFor="reason" className="block text-sm font-medium text-ink">Reason for the change</label>
              <textarea id="reason" name="reason" rows={2} maxLength={1000} className={input(errors.reason)} />
              {errors.reason && <p className="mt-1 text-xs text-red-700">{errors.reason}</p>}
            </div>
            {isAdmin && <button disabled={busy} className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">Save delivery settings</button>}
          </fieldset>
        </Form>

        <h2 className="mt-8 text-sm font-semibold uppercase tracking-wider text-slate-500">Active deliveries ({deliveries.length}) · live, refreshes every 15 seconds</h2>
        <div className="mt-3"><MapView points={points} height={360} label="Map of active deliveries" /></div>
        <div className="mt-4 overflow-x-auto rounded-2xl border border-brand-100 bg-white">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="bg-cream text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Order</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Courier</th><th className="px-4 py-3">Trip</th><th className="px-4 py-3">Last location</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-brand-50">
              {deliveries.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No active deliveries.</td></tr>}
              {deliveries.map((d) => (
                <tr key={d.id} className="align-top">
                  <td className="px-4 py-3"><span className="font-semibold text-ink">{d.number}</span><span className="block text-xs text-slate-500">{d.store}</span></td>
                  <td className="px-4 py-3">{COURIER_STATUS_LABEL[d.status]}</td>
                  <td className="px-4 py-3">{d.courier ? <>{d.courier.full_name}<span className="block text-xs text-slate-500" dir="ltr">{d.courier.phone}</span></> : <span className="text-slate-400">—</span>}</td>
                  <td className="px-4 py-3">{d.distance_km} km · {money(d.fee_minor)}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{d.last_location_at ? formatDateTime(d.last_location_at) : "—"}</td>
                  <td className="px-4 py-3">{d.status === "accepted" && <ReasonAction intent="reopen" id={d.id} label="Take job back" danger placeholder="Why (sent to the courier)" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {isAdmin && (
          <section className="mt-10">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500">💸 Pay couriers — fees and tips buyers paid online ({payouts.length})</h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">Send the amount to the courier's account (telebirr, CBE…), then enter the transfer reference here. Cash and transfer payments go straight to couriers and never appear here.</p>
            <ul className="mt-3 space-y-3">
              {payouts.length === 0 && <li className="rounded-2xl border border-dashed border-brand-200 bg-white p-6 text-center text-sm text-slate-500">Nothing owed. 🎉</li>}
              {payouts.map((p) => (
                <li key={p.courier_id} className="flex flex-wrap items-center gap-4 rounded-2xl border border-brand-100 bg-white p-4 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">{p.full_name} <span className="font-normal text-slate-500" dir="ltr">{p.phone}</span></p>
                    <p className="text-slate-700">{p.payout_provider_name ?? p.payout_method}: <span className="font-mono">{p.payout_account_number}</span> ({p.payout_account_name})</p>
                    <p className="text-xs text-slate-500">{p.deliveries} deliveries since {formatDateTime(p.oldest)} · fees {money(p.fees_minor)} + tips {money(p.tips_minor)}</p>
                  </div>
                  <p className="text-xl font-bold text-ink">{money(p.fees_minor + p.tips_minor)}</p>
                  <Form method="post" className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="intent" value="payout" />
                    <input type="hidden" name="id" value={p.courier_id} />
                    <label className="sr-only" htmlFor={`ref-${p.courier_id}`}>Transfer reference</label>
                    <input id={`ref-${p.courier_id}`} name="reference" required maxLength={120} placeholder="Transfer reference" className="w-44 rounded-xl border border-brand-200 px-3 py-2" />
                    <button className="rounded-full bg-brand-700 px-4 py-2 font-semibold text-white hover:bg-brand-600">Mark paid</button>
                  </Form>
                </li>
              ))}
            </ul>
          </section>
        )}
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
