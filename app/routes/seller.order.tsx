import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/seller.order";
import { SiteHeader } from "../components/SiteHeader";
import { requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { formatMoney } from "../lib/money";
import { OrderTimeline, type TimelineEvent } from "../components/OrderTimeline";
import { nextSteps } from "../modules/shop/fulfillment";
import { bpsToPercentText, methodName } from "../modules/payments/settings";
import { handleDeliveryAction, loadDeliveriesFor } from "../modules/delivery/delivery.server";
import { CourierPanel } from "../components/CourierPanel";
import { useAutoRefresh } from "../components/DeliveryMap";
import { useT } from "../i18n/useT";
import type { MessageKey } from "../i18n/translate";

type ActionResult = { ok: boolean; message: string; key?: MessageKey };

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Order ${loaderData?.order.order_number ?? ""} — Seller — Marzeneb` }, { name: "robots", content: "noindex" }];
}

type SellerOrderDetail = {
  id: string;
  order_number: string;
  status: string;
  subtotal_minor: number;
  discount_minor: number;
  coupon_code: string | null;
  refunded_minor: number;
  currency: "ETB";
  contact_name: string;
  contact_phone: string;
  ship_city: string | null;
  ship_address: string | null;
  buyer_note: string | null;
  tracking_note: string | null;
  created_at: string;
  commission_bps: number;
  commission_minor: number;
  direct_status: "awaiting" | "reported" | "confirmed" | "rejected" | null;
  direct_method: string | null;
  direct_reference: string | null;
  direct_reported_at: string | null;
  direct_seller_note: string | null;
  download_approved_at: string | null;
  seller_order_events: TimelineEvent[];
  order_items: { id: string; title: string; department: string; quantity: number; unit_price_minor: number; line_total_minor: number }[];
};

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request, params }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });

  // Row-level security: sellers only ever see their OWN part of an order
  const [{ data: row }, { data: profile }, { data: disputes }] = await Promise.all([
    supabase
      .from("seller_orders")
      .select(
        "id, order_number, status, subtotal_minor, discount_minor, coupon_code, refunded_minor, currency, contact_name, contact_phone, ship_city, ship_address, buyer_note, tracking_note, created_at, commission_bps, commission_minor, direct_status, direct_method, direct_reference, direct_reported_at, direct_seller_note, download_approved_at, order_items(id, title, department, quantity, unit_price_minor, line_total_minor), seller_order_events(status, actor, note, created_at)",
      )
      .eq("id", params.id)
      .eq("store_id", store.id)
      .order("created_at", { referencedTable: "seller_order_events", ascending: true })
      .maybeSingle(),
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    supabase.from("disputes").select("id, status").eq("seller_order_id", params.id).order("created_at", { ascending: false }).limit(5),
  ]);
  const found = row as unknown as SellerOrderDetail | null;
  if (!found) throw new Response("Not found", { status: 404, headers });
  const courier = await loadDeliveriesFor(supabase, user.id, { sellerOrderId: found.id });

  // Privacy: buyer contact details are only sent once the order is paid.
  const paid = !["awaiting_payment", "cancelled"].includes(found.status);
  const order = paid
    ? found
    : { ...found, contact_name: "", contact_phone: "", ship_city: null, ship_address: null, buyer_note: null };

  const hasPhysical = found.order_items.some((i) => i.department === "physical");
  return data(
    {
      displayName: profile?.display_name ?? user.email ?? "Seller",
      order,
      steps: nextSteps(found.status, hasPhysical),
      disputes: (disputes as { id: string; status: string }[] | null) ?? [],
      courier,
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();

  // Courier box (hand-over, rating)
  const deliveryResult = await handleDeliveryAction(supabase, form);
  if (deliveryResult) return data<ActionResult>({ ok: deliveryResult.ok, message: "", key: deliveryResult.key }, { headers });

  // Digital products: the seller approves the buyer's download
  if (form.get("intent") === "approve-download") {
    const { error } = await supabase.rpc("seller_approve_download", { target_seller_order: params.id });
    return data<ActionResult>(
      error ? { ok: false, message: "The download can't be approved now. Refresh the page." } : { ok: true, message: "✅ Download approved. The buyer can download the file now." },
      { headers },
    );
  }

  // "Pay each other": the seller checks their own account and answers
  if (form.get("intent") === "confirm-payment") {
    const { error } = await supabase.rpc("seller_confirm_direct_payment", { target_seller_order: params.id });
    return data(
      error
        ? { ok: false, message: "This payment was already handled or the order was cancelled. Refresh the page." }
        : { ok: true, message: "✅ Payment confirmed. The buyer was told — you can now prepare the order." },
      { headers },
    );
  }
  if (form.get("intent") === "reject-payment") {
    const note = String(form.get("reason") ?? "").trim().slice(0, 200);
    const { error } = await supabase.rpc("seller_reject_direct_payment", { target_seller_order: params.id, note });
    return data(
      error
        ? { ok: false, message: error.message.includes("NOTE_REQUIRED") ? "Tell the buyer what's wrong (at least 5 characters)." : "This payment can't be rejected now. Refresh the page." }
        : { ok: true, message: "The buyer was asked to check their payment and send the reference again." },
      { headers },
    );
  }

  const next = String(form.get("next") ?? "");
  const note = String(form.get("note") ?? "").trim().slice(0, 200);
  const { error } = await supabase.rpc("seller_update_order_status", {
    target_order: params.id,
    next_status: next,
    update_note: note || null,
  });
  return data(
    error
      ? { ok: false, message: "That update isn't allowed right now. Refresh the page and try again." }
      : { ok: true, message: next === "shipped" ? "Marked as shipped. The buyer can see your note." : "Order updated. The buyer can see the change." },
    { headers },
  );
}

const STATUS_LABEL: Record<string, string> = {
  awaiting_payment: "Awaiting payment — don't send anything yet",
  paid: "Paid — ready for you to prepare",
  processing: "Processing — you're preparing this order",
  shipped: "Shipped — on its way to the buyer",
  delivered: "Delivered — waiting for the buyer to confirm",
  completed: "Completed — the buyer confirmed receipt 🎉",
  cancelled: "Cancelled — don't send anything",
};

export default function SellerOrder({ loaderData, actionData }: Route.ComponentProps) {
  const { displayName, order, steps, disputes, courier } = loaderData;
  const t = useT();
  const delivery = courier.deliveries[0] ?? null;
  useAutoRefresh(!!delivery && ["accepted", "picked_up", "arrived"].includes(delivery.status), 30000);
  const courierSteps = delivery && delivery.status !== "cancelled" ? steps.filter((s) => s.status === "processing") : steps;
  const activeDispute = disputes.find((d) => ["open", "seller_declined", "escalated"].includes(d.status));
  const busy = useNavigation().state !== "idle";
  const needsNote = courierSteps.some((s) => s.askNote);
  const money = (m: number) => formatMoney({ amountMinor: m, currency: order.currency });
  const paid = !["awaiting_payment", "cancelled"].includes(order.status);
  const telHref = `tel:${order.contact_phone}`;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/seller/orders" className="text-sm font-semibold text-brand-700">← Orders</a>
        <h1 className="mt-3 text-2xl font-bold text-ink">{order.order_number}</h1>
        <p className="mt-1 text-sm text-slate-600">Received {new Date(order.created_at).toLocaleString("en")}</p>
        {activeDispute && (
          <a href={`/disputes/${activeDispute.id}`} className="mt-4 flex items-center justify-between rounded-2xl bg-red-50 p-4 text-sm font-semibold text-red-800 ring-1 ring-red-200">
            <span>⚖️ The buyer opened a dispute about this order — please answer within 3 days.</span>
            <span aria-hidden="true">→</span>
          </a>
        )}
        {!activeDispute && disputes.length > 0 && (
          <a href={`/disputes/${disputes[0].id}`} className="mt-3 inline-block text-sm font-semibold text-slate-600 hover:underline">⚖️ See the earlier dispute</a>
        )}

        {(() => {
          const r = actionData as ActionResult | undefined;
          if (!r || (!r.message && !r.key)) return null;
          return (
            <p role="status" className={`mt-6 rounded-xl p-4 text-sm ${r.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>
              {r.key ? t(r.key) : r.message}
            </p>
          );
        })()}
        <p className={`mt-6 rounded-xl p-4 text-sm font-semibold ${paid ? "bg-brand-50 text-brand-800" : "bg-slate-100 text-slate-700"}`}>
          {STATUS_LABEL[order.status] ?? order.status}
          {order.tracking_note && <span className="mt-1 block font-normal">Tracking: {order.tracking_note}</span>}
        </p>

        {/* Digital products: approve the download */}
        {order.order_items.some((i) => i.department === "digital") && !order.download_approved_at && ["paid", "processing", "shipped", "delivered"].includes(order.status) && (
          <Form method="post" className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-gold-300 bg-gold-50 p-5 text-sm">
            <span className="flex-1">
              <strong>💾 The buyer is waiting for the download.</strong> Approve it within 48 hours, otherwise the buyer can report a problem
              and ask for a refund. Use 💬 Message buyer if you have questions first.
            </span>
            <button name="intent" value="approve-download" disabled={busy} className="rounded-full bg-brand-700 px-5 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
              Approve download
            </button>
          </Form>
        )}

        {/* "Pay each other": check the money arrived */}
        {order.direct_status && order.status === "awaiting_payment" && (
          <section className="mt-4 rounded-2xl border border-gold-300 bg-gold-50 p-5 text-sm">
            <p className="font-semibold text-ink">💰 The buyer pays you directly: {money(order.subtotal_minor - order.discount_minor)}</p>
            {order.direct_status === "reported" && (
              <p className="mt-2 text-slate-700">
                The buyer says they paid with <strong>{methodName(order.direct_method ?? "")}</strong>
                {" "}· reference <strong dir="ltr" className="font-mono">{order.direct_reference}</strong>
                {order.direct_reported_at && <> · {new Date(order.direct_reported_at).toLocaleString("en")}</>}.
                <span className="mt-1 block">Open your {methodName(order.direct_method ?? "")} app or statement and check the money really arrived before you confirm. Don't trust screenshots alone.</span>
              </p>
            )}
            {order.direct_status === "awaiting" && (
              <p className="mt-2 text-slate-700">The buyer hasn't reported paying yet. If the money already arrived in your account, you can confirm it now.</p>
            )}
            {order.direct_status === "rejected" && (
              <p className="mt-2 text-slate-700">You told the buyer: “{order.direct_seller_note}”. Waiting for them to check and send the reference again.</p>
            )}
            <div className="mt-4 flex flex-wrap items-start gap-3">
              <Form method="post" onSubmit={(e) => { if (!confirm("Confirm that the money is in your account? The buyer will be told to expect the order.")) e.preventDefault(); }}>
                <button name="intent" value="confirm-payment" disabled={busy} className="rounded-full bg-brand-700 px-5 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
                  ✅ I received the money
                </button>
              </Form>
              {order.direct_status === "reported" && (
                <details className="rounded-2xl">
                  <summary className="cursor-pointer list-none rounded-full border border-red-300 px-5 py-2.5 font-semibold text-red-700 hover:bg-red-50">Money didn't arrive</summary>
                  <Form method="post" className="mt-2 w-72 rounded-2xl bg-white p-3 ring-1 ring-brand-100">
                    <label htmlFor="reason" className="text-xs text-slate-600">What should the buyer check? (sent to them)</label>
                    <textarea id="reason" name="reason" required minLength={5} maxLength={200} rows={3} placeholder="e.g. No payment with this reference in my telebirr."
                      className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2 text-sm" />
                    <button name="intent" value="reject-payment" className="mt-2 w-full rounded-full bg-red-700 py-2 text-sm font-semibold text-white hover:bg-red-800">Tell the buyer</button>
                  </Form>
                </details>
              )}
            </div>
          </section>
        )}

        {/* Next step for the seller */}
        {courierSteps.length > 0 && (
          <Form method="post" className="mt-4 rounded-2xl border border-gold-300 bg-gold-50 p-5">
            <p className="font-semibold text-ink">Update the buyer</p>
            {needsNote && (
              <div className="mt-3">
                <label htmlFor="note" className="text-sm text-slate-700">
                  Note for the buyer (optional), e.g. courier name, tracking number, delivery time
                </label>
                <input
                  id="note"
                  name="note"
                  maxLength={200}
                  className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100"
                />
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {courierSteps.map((s) => (
                <button
                  key={s.status}
                  name="next"
                  value={s.status}
                  disabled={busy}
                  className={`rounded-full px-5 py-2.5 text-sm font-semibold disabled:opacity-60 ${
                    s.primary ? "bg-brand-700 text-white hover:bg-brand-600" : "border border-brand-700 text-brand-700 hover:bg-white"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </Form>
        )}
        {order.status === "delivered" && (
          <p className="mt-4 rounded-xl bg-cream p-4 text-sm text-slate-700">Waiting for the buyer to confirm they received it.</p>
        )}

        {delivery && (
          <section className="mt-6 overflow-hidden rounded-2xl border border-brand-100 bg-white">
            {delivery.status === "waiting_payment" && order.status === "paid" && (
              <p className="px-5 pt-4 text-sm font-semibold text-gold-900">👉 Click “Start preparing” above: couriers near your store get the job straight away.</p>
            )}
            {delivery.status === "open" && <p className="px-5 pt-4 text-sm text-slate-600">Couriers nearby can see the job now. Prepare the package; the first courier to accept will come to your pickup point.</p>}
            <CourierPanel role="seller" delivery={delivery} card={courier.cards[delivery.id] ?? null} myRating={courier.ratings.find((r) => r.delivery_id === delivery.id) ?? null} />
          </section>
        )}

        <section className="mt-6 overflow-hidden rounded-2xl border border-brand-100 bg-white">
          <h2 className="bg-cream px-5 py-3 font-semibold text-ink">Items to send</h2>
          <ul className="divide-y divide-brand-50 px-5">
            {order.order_items.map((it) => (
              <li key={it.id} className="flex justify-between gap-4 py-3 text-sm">
                <span>
                  <strong>{it.quantity} ×</strong> {it.title}
                  <span className="ml-2 text-xs text-slate-500">({it.department})</span>
                </span>
                <span className="shrink-0">{money(it.line_total_minor)}</span>
              </li>
            ))}
          </ul>
          {order.discount_minor > 0 && (
            <div className="border-t border-brand-50 px-5 py-2 text-right text-sm text-slate-600">
              <p>Items {money(order.subtotal_minor)}</p>
              <p className="font-semibold text-brand-700">🏷️ Your code {order.coupon_code}: −{money(order.discount_minor)}</p>
            </div>
          )}
          {order.refunded_minor > 0 && (
            <p className="border-t border-brand-50 px-5 py-2 text-right text-sm font-semibold text-red-700">💸 Refunded to the buyer −{money(order.refunded_minor)}</p>
          )}
          {order.commission_minor > 0 && (
            <p className="border-t border-brand-50 px-5 py-2 text-right text-sm text-slate-600">Marzeneb commission ({bpsToPercentText(order.commission_bps)}%) −{money(order.commission_minor)}</p>
          )}
          <p className="border-t border-brand-50 px-5 py-3 text-right font-bold text-brand-700">
            {order.commission_minor > 0 ? "You receive" : "Your total"} {money(order.subtotal_minor - order.discount_minor - order.refunded_minor - order.commission_minor)}
          </p>
          {order.direct_status === "confirmed" && (
            <p className="border-t border-brand-50 px-5 py-2 text-right text-xs text-slate-500">
              Paid directly to you{order.direct_method ? ` by ${methodName(order.direct_method)}` : ""}{order.direct_reference ? ` · ref. ${order.direct_reference}` : ""}
            </p>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-brand-100 bg-white p-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-ink">Buyer and delivery</h2>
            <span className="flex flex-wrap gap-2">
            {paid && (
              <Form method="post" action="/messages/start">
                <input type="hidden" name="sellerOrderId" value={order.id} />
                <button className="rounded-full border border-brand-700 px-4 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50">💬 Message buyer</button>
              </Form>
            )}
            <a href={`/help/contact?order=${order.id}&topic=selling`} className="rounded-full border border-slate-300 px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">🆘 Get help</a>
            </span>
          </div>
          {paid ? (
            <dl className="mt-3 grid gap-3 sm:grid-cols-2">
              <div><dt className="text-slate-500">Name</dt><dd className="font-medium">{order.contact_name}</dd></div>
              <div><dt className="text-slate-500">Phone</dt><dd><a href={telHref} className="font-medium text-brand-700 underline">{order.contact_phone}</a></dd></div>
              {order.ship_address && (
                <div className="sm:col-span-2"><dt className="text-slate-500">Deliver to</dt><dd className="font-medium">{order.ship_address}, {order.ship_city}</dd></div>
              )}
              {order.buyer_note && (
                <div className="sm:col-span-2"><dt className="text-slate-500">Buyer's note</dt><dd className="italic">“{order.buyer_note}”</dd></div>
              )}
            </dl>
          ) : (
            <p className="mt-2 text-slate-600">Buyer details appear once the order is paid.</p>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-brand-100 bg-white p-5">
          <h2 className="mb-4 font-semibold text-ink">History</h2>
          <OrderTimeline events={order.seller_order_events} />
        </section>
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Order not found</h1>
      <a href="/seller/orders" className="mt-6 font-semibold text-brand-700">← Orders</a>
    </div>
  );
}
