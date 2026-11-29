import { data, Form, redirect, useSearchParams } from "react-router";
import type { Route } from "./+types/order";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { confirmReceived, getBuyerOrder } from "../modules/shop/orders.server";
import { OrderTimeline } from "../components/OrderTimeline";
import { mockPaymentProvider } from "../modules/payments/provider.server";
import { formatMoney } from "../lib/money";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Order ${loaderData?.order.order_number ?? ""} — Merkeb` }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request, params }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect(`/login?redirectTo=/orders/${params.id}`, { headers });
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const order = await getBuyerOrder(supabase, params.id);
  if (!order) throw new Response("Not found", { status: 404, headers });
  const latest = order.payments[0] ?? null;
  return data(
    {
      headerUser,
      order,
      payUrl: latest && latest.status === "initiated" ? mockPaymentProvider.checkoutUrl(latest.id) : null,
      canRetry: order.status === "pending_payment" && (!latest || latest.status !== "initiated"),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "confirm") {
    const sellerOrderId = String(form.get("sellerOrderId") ?? "");
    const ok = UUID.test(sellerOrderId) && (await confirmReceived(supabase, sellerOrderId));
    return data({ message: ok ? "Thank you! You confirmed you received it. You'll be able to leave a review soon." : "Couldn't confirm. Please refresh and try again." }, { headers });
  }
  if (intent === "retry") {
    const { data: paymentId, error } = await supabase.rpc("retry_payment", { target_order: params.id });
    if (!error && paymentId) throw redirect(mockPaymentProvider.checkoutUrl(paymentId as string), { headers });
    return data({ message: "This order can no longer be paid. It may have expired." }, { headers });
  }
  if (intent === "cancel") {
    const { error } = await supabase.rpc("cancel_unpaid_order", { target_order: params.id });
    return data({ message: error ? "This order can't be cancelled." : "Order cancelled. Items were returned to stock." }, { headers });
  }
  return data({ message: "Unknown action." }, { status: 400, headers });
}

const ORDER_STATUS = {
  pending_payment: { label: "Waiting for payment", style: "bg-gold-100 text-gold-900" },
  paid: { label: "Paid", style: "bg-brand-50 text-brand-800" },
  cancelled: { label: "Cancelled", style: "bg-slate-100 text-slate-700" },
} as const;

const SELLER_STATUS: Record<string, string> = {
  awaiting_payment: "Awaiting payment",
  paid: "Paid · waiting for the seller",
  processing: "Seller is preparing",
  shipped: "On its way",
  delivered: "Delivered",
  completed: "Completed ✓",
  cancelled: "Cancelled",
};

const BANNERS: Record<string, { text: string; style: string }> = {
  paid: { text: "🎉 Payment successful! Your sellers have been notified.", style: "bg-brand-50 text-brand-800" },
  failed: { text: "❌ The payment failed. You can try again below. Your items stay reserved for 30 minutes.", style: "bg-red-50 text-red-800" },
  cancelled: { text: "Order cancelled. The items were returned to stock.", style: "bg-slate-100 text-slate-700" },
  unchanged: { text: "This payment was already processed.", style: "bg-slate-100 text-slate-700" },
  error: { text: "Something went wrong with the payment. Please try again.", style: "bg-red-50 text-red-800" },
};

export default function OrderPage({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, order, payUrl, canRetry } = loaderData;
  const [params] = useSearchParams();
  const banner = BANNERS[params.get("payment") ?? ""];
  const status = ORDER_STATUS[order.status];
  const money = (m: number) => formatMoney({ amountMinor: m, currency: order.currency });
  const expires = new Date(order.expires_at).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        {banner && !actionData && <p role="status" className={`mb-6 rounded-xl p-4 text-sm font-medium ${banner.style}`}>{banner.text}</p>}
        {actionData?.message && <p role="status" className="mb-6 rounded-xl bg-slate-100 p-4 text-sm">{actionData.message}</p>}

        <a href="/orders" className="text-sm font-semibold text-brand-700">← My orders</a>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-slate-500">Order</p>
            <h1 className="text-2xl font-bold text-ink">{order.order_number}</h1>
          </div>
          <span className={`rounded-full px-4 py-1.5 text-sm font-bold ${status.style}`}>{status.label}</span>
        </div>
        <p className="mt-1 text-sm text-slate-600">Placed {new Date(order.created_at).toLocaleString("en")}</p>

        {order.status === "pending_payment" && (
          <div className="mt-6 flex flex-wrap items-center gap-3 rounded-2xl border border-gold-300 bg-gold-50 p-4">
            <p className="flex-1 text-sm text-gold-900">Pay before {expires} or the items are released.</p>
            {payUrl && <a href={payUrl} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600">Pay now</a>}
            {canRetry && (
              <Form method="post"><button name="intent" value="retry" className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600">Try payment again</button></Form>
            )}
            <Form method="post" onSubmit={(e) => { if (!confirm("Cancel this order?")) e.preventDefault(); }}>
              <button name="intent" value="cancel" className="rounded-full px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Cancel order</button>
            </Form>
          </div>
        )}

        {/* One section per seller */}
        <div className="mt-8 space-y-4">
          {order.seller_orders.map((so) => (
            <section key={so.id} className="overflow-hidden rounded-2xl border border-brand-100 bg-white">
              <header className="flex flex-wrap items-center justify-between gap-2 bg-cream px-5 py-3">
                <span className="font-semibold text-ink">🏪 {so.stores?.name ?? "Seller"}</span>
                <span className="text-xs font-semibold text-brand-800">{SELLER_STATUS[so.status] ?? so.status}</span>
              </header>
              <ul className="divide-y divide-brand-50 px-5">
                {so.order_items.map((it, i) => (
                  <li key={i} className="flex justify-between gap-4 py-3 text-sm">
                    <span>{it.quantity} × {it.title}</span>
                    <span className="shrink-0 font-medium">{money(it.line_total_minor)}</span>
                  </li>
                ))}
              </ul>
              <p className="border-t border-brand-50 px-5 py-2 text-right text-sm text-slate-600">Subtotal {money(so.subtotal_minor)}</p>

              {so.tracking_note && (
                <p className="border-t border-brand-50 bg-brand-50 px-5 py-2 text-sm text-brand-800">🚚 {so.tracking_note}</p>
              )}

              {(so.status === "shipped" || so.status === "delivered") && (
                <Form method="post" className="flex flex-wrap items-center justify-between gap-3 border-t border-gold-200 bg-gold-50 px-5 py-3">
                  <input type="hidden" name="sellerOrderId" value={so.id} />
                  <span className="text-sm text-gold-900">Got everything from this seller?</span>
                  <button name="intent" value="confirm" className="rounded-full bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600">
                    ✅ I received it
                  </button>
                </Form>
              )}

              {so.seller_order_events.length > 1 && (
                <details className="border-t border-brand-50 px-5 py-3">
                  <summary className="cursor-pointer text-sm font-semibold text-brand-700">Order history</summary>
                  <div className="mt-4">
                    <OrderTimeline events={so.seller_order_events} />
                  </div>
                </details>
              )}
            </section>
          ))}
        </div>

        <div className="mt-4 flex justify-between rounded-2xl bg-brand-700 p-5 text-lg font-bold text-white">
          <span>Total</span>
          <span>{money(order.total_minor)}</span>
        </div>

        <section className="mt-6 grid gap-4 rounded-2xl border border-brand-100 bg-white p-5 text-sm sm:grid-cols-2">
          <div>
            <p className="font-semibold text-ink">Contact</p>
            <p className="mt-1 text-slate-600">{order.contact_name}<br />{order.contact_phone}</p>
          </div>
          {order.ship_address && (
            <div>
              <p className="font-semibold text-ink">Delivery</p>
              <p className="mt-1 text-slate-600">{order.ship_address}<br />{order.ship_city}</p>
            </div>
          )}
          {order.buyer_note && <p className="text-slate-600 sm:col-span-2">Note: {order.buyer_note}</p>}
        </section>

        <p className="mt-6 text-xs text-slate-500">
          Payment attempts: {[...order.payments].reverse().map((p) => p.status).join(" → ") || "none"} · Test payments only, no real money.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Order not found</h1>
      <a href="/" className="mt-6 font-semibold text-brand-700">← Back to Merkeb</a>
    </div>
  );
}
