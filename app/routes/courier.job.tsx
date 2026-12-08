import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/courier.job";
import { SiteHeader } from "../components/SiteHeader";
import { LiveLocationSender, MapView, useAutoRefresh, type MapPoint } from "../components/DeliveryMap";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { courierErrorText, DELIVERY_COLUMNS, normalizeDelivery, type DeliveryRow } from "../modules/delivery/delivery.server";
import { ACTIVE_STATUSES, COURIER_STATUS_LABEL, isValidPoint } from "../modules/delivery/delivery";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Delivery — Courier — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type Contacts = {
  store_name: string; seller_phone: string | null; pickup_note: string | null; buyer_name: string; buyer_phone: string;
  ship_city: string | null; ship_address: string | null; buyer_note: string | null; order_number: string;
};
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request, params }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect(`/login?redirectTo=/courier/jobs/${params.id}`, { headers });
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const [{ data: row }, { data: contacts }] = await Promise.all([
    supabase.from("deliveries").select(DELIVERY_COLUMNS).eq("id", params.id).eq("courier_id", user.id).maybeSingle(),
    supabase.rpc("courier_job_contacts", { target_delivery: params.id }),
  ]);
  if (!row) throw new Response("Not found", { status: 404, headers });
  return data(
    { headerUser, d: normalizeDelivery(row as DeliveryRow), contacts: (contacts as Contacts[] | null)?.[0] ?? null },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const STEP: Record<string, { fn: string; ok: string }> = {
  release: { fn: "courier_release_job", ok: "You gave the job back. Another courier can take it." },
  pickup: { fn: "courier_confirm_pickup", ok: "Thanks! Pickup is complete when the seller also confirms the hand-over." },
  arrived: { fn: "courier_mark_arrived", ok: "The buyer was told you have arrived." },
  fee: { fn: "courier_confirm_fee", ok: "Delivery fee confirmed. 🎉" },
};

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  if (intent === "location") {
    const lat = Number(form.get("lat"));
    const lng = Number(form.get("lng"));
    if (!isValidPoint(lat, lng)) return data({ ok: false, message: "" }, { headers });
    const { error } = await supabase.rpc("courier_update_location", { target_delivery: params.id, lat, lng });
    return data({ ok: !error, message: "" }, { headers });
  }
  const step = STEP[intent];
  if (!step) return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
  const { error } = await supabase.rpc(step.fn, { target_delivery: params.id });
  if (error) return data({ ok: false, message: courierErrorText(error.message) }, { status: 400, headers });
  if (intent === "release") throw redirect("/courier", { headers });
  return data({ ok: true, message: step.ok }, { headers });
}

export default function CourierJob({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, d, contacts } = loaderData;
  const busy = useNavigation().state === "submitting";
  const active = ACTIVE_STATUSES.includes(d.status);
  useAutoRefresh(active, 60000);
  const money = (m: number) => formatMoney({ amountMinor: m, currency: "ETB" });
  const points: MapPoint[] = [
    { lat: d.pickup_lat, lng: d.pickup_lng, kind: "pickup", label: `Pickup: ${contacts?.store_name ?? "seller"}` },
    { lat: d.drop_lat, lng: d.drop_lng, kind: "drop", label: "Delivery point" },
    ...(d.last_lat !== null && d.last_lng !== null ? [{ lat: d.last_lat, lng: d.last_lng, kind: "courier" as const, label: "You" }] : []),
  ];
  // Opens Google Maps (app on phones) with turn-by-turn directions from where you are now
  const nav = (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
  const goingTo = d.status === "accepted" ? { lat: d.pickup_lat, lng: d.pickup_lng, label: `Navigate to ${contacts?.store_name ?? "the seller"}` }
    : d.status === "picked_up" || d.status === "arrived" ? { lat: d.drop_lat, lng: d.drop_lng, label: `Navigate to ${contacts?.buyer_name ?? "the buyer"}` } : null;
  const total = d.fee_minor + d.tip_minor;
  const button = "rounded-full bg-brand-700 px-5 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60";

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/courier" className="text-sm font-semibold text-brand-700">← Courier dashboard</a>
        <h1 className="mt-3 text-2xl font-bold text-ink">{contacts?.order_number ?? "Delivery"}</h1>
        <p className="mt-1 rounded-xl bg-brand-50 p-3 font-semibold text-brand-800">{COURIER_STATUS_LABEL[d.status]}</p>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}

        {goingTo && (
          <a href={nav(goingTo.lat, goingTo.lng)} target="_blank" rel="noopener noreferrer"
            className="mt-4 flex items-center justify-center gap-2 rounded-2xl bg-brand-700 px-5 py-4 text-lg font-bold text-white hover:bg-brand-600">
            🧭 {goingTo.label}
          </a>
        )}
        <div className="mt-4"><LiveLocationSender active={active} action={`/courier/jobs/${d.id}`} /></div>
        <p className="mt-1 text-xs text-slate-500">Keep this page open while you drive: the buyer, the seller and Marzeneb staff see your position on the map.</p>
        <div className="mt-4"><MapView points={points} height={320} label="Map with pickup and delivery points" /></div>
        <p className="mt-2 text-sm text-slate-600">{d.distance_km} km straight line · delivery fee <strong>{money(d.fee_minor)}</strong> (paid by the buyer when they receive the order)</p>

        {contacts && (
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <section className="rounded-2xl border border-brand-100 bg-white p-5 text-sm">
              <h2 className="font-semibold text-ink">🏪 Pick up from</h2>
              <p className="mt-2 font-medium">{contacts.store_name}</p>
              {contacts.pickup_note && <p className="text-slate-600">{contacts.pickup_note}</p>}
              {contacts.seller_phone && <a href={`tel:${contacts.seller_phone}`} className="mt-1 inline-block font-semibold text-brand-700 underline" dir="ltr">{contacts.seller_phone}</a>}
              <a href={nav(d.pickup_lat, d.pickup_lng)} target="_blank" rel="noopener noreferrer" className="mt-2 block text-xs font-semibold text-brand-700 hover:underline">🧭 Directions ↗</a>
            </section>
            <section className="rounded-2xl border border-brand-100 bg-white p-5 text-sm">
              <h2 className="font-semibold text-ink">🏠 Deliver to</h2>
              <p className="mt-2 font-medium">{contacts.buyer_name}</p>
              <p className="text-slate-600">{contacts.ship_address}{contacts.ship_city ? `, ${contacts.ship_city}` : ""}</p>
              <a href={`tel:${contacts.buyer_phone}`} className="mt-1 inline-block font-semibold text-brand-700 underline" dir="ltr">{contacts.buyer_phone}</a>
              {contacts.buyer_note && <p className="mt-1 italic text-slate-600">“{contacts.buyer_note}”</p>}
              <a href={nav(d.drop_lat, d.drop_lng)} target="_blank" rel="noopener noreferrer" className="mt-2 block text-xs font-semibold text-brand-700 hover:underline">🧭 Directions ↗</a>
            </section>
          </div>
        )}

        <section className="mt-6 space-y-3 rounded-2xl border border-gold-300 bg-gold-50 p-5 text-sm">
          {d.status === "accepted" && (
            <>
              <p>1. Go to the seller. 2. Check the items and tap <strong>I received the items</strong>. 3. The seller taps <strong>Shipped with this courier</strong>. Then you're on your way to the buyer.</p>
              <p className="text-slate-600">
                Seller: {d.seller_handed_at ? `✅ handed over ${formatDateTime(d.seller_handed_at)}` : "⏳ not yet"} · You: {d.courier_picked_at ? "✅ received" : "⏳ not yet"}
              </p>
              <div className="flex flex-wrap gap-2">
                {!d.courier_picked_at && <Form method="post"><button name="intent" value="pickup" disabled={busy} className={button}>📦 I received the items</button></Form>}
                {!d.courier_picked_at && !d.seller_handed_at && (
                  <Form method="post" onSubmit={(e) => { if (!confirm("Give this job back? Another courier can take it.")) e.preventDefault(); }}>
                    <button name="intent" value="release" className="rounded-full px-4 py-2.5 font-semibold text-red-700 hover:bg-red-50">Give job back</button>
                  </Form>
                )}
              </div>
            </>
          )}
          {d.status === "picked_up" && (
            <>
              <p>Bring the package to the buyer. Tap below when you are there.</p>
              <Form method="post"><button name="intent" value="arrived" disabled={busy} className={button}>📍 I have arrived</button></Form>
            </>
          )}
          {(d.status === "arrived" || d.status === "delivered") && (
            <>
              <p>Give the package to the buyer. They tap “I received the order” and choose how to pay you.</p>
              <p className="text-slate-600">Buyer: {d.status === "delivered" ? "✅ confirmed receipt" : "⏳ not yet"} · Fee: {d.fee_received_at ? "✅ received" : "⏳ not yet"}</p>
              {d.status === "delivered" && (
                <p className="rounded-xl bg-white p-3 font-semibold text-ink">
                  {d.fee_method === "online" ? `💳 The buyer is paying ${money(total)} online — Marzeneb sends it to your account.`
                    : d.fee_method === "transfer" ? `📲 The buyer is sending ${money(total)} to your account.`
                    : `💵 Collect ${money(total)} in cash.`}
                  {d.tip_minor > 0 && <span className="block text-sm font-normal text-brand-800">Includes a tip of {money(d.tip_minor)} 🎉</span>}
                </p>
              )}
              {!d.fee_received_at && (
                <Form method="post"><button name="intent" value="fee" disabled={busy} className={button}>💵 {d.fee_method === "online" ? "The buyer paid me by hand instead" : `Fee received${d.status === "delivered" ? ` (${money(total)})` : ""}`}</button></Form>
              )}
            </>
          )}
          {d.status === "completed" && (
            <p className="font-semibold text-brand-800">
              Completed — thank you! 🎉 {money(total)}{d.tip_minor > 0 ? ` (with ${money(d.tip_minor)} tip)` : ""}
              {d.payout_status === "owed" && <span className="block font-normal text-slate-700">Paid online — Marzeneb will send it to your account soon.</span>}
              {d.payout_status === "paid" && <span className="block font-normal text-slate-700">Marzeneb has paid this to your account.</span>}
            </p>
          )}
          {d.status === "cancelled" && <p className="font-semibold text-slate-700">This delivery was cancelled.</p>}
        </section>
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Delivery not found</h1>
      <a href="/courier" className="mt-6 font-semibold text-brand-700">← Courier dashboard</a>
    </div>
  );
}
