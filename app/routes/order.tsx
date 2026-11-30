import { data, Form, redirect, useSearchParams } from "react-router";
import type { Route } from "./+types/order";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { confirmReceived, getBuyerOrder, getMyReviews, reviewErrorMessage } from "../modules/shop/orders.server";
import { StarInput } from "../components/StarInput";
import { Stars } from "../components/ReviewList";
import { OrderTimeline } from "../components/OrderTimeline";
import { formatBytes, getListingFiles } from "../modules/catalog/files.server";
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

  // Download files for digital items in PAID seller orders (the database double-checks the purchase)
  const PAID = ["paid", "processing", "shipped", "delivered", "completed"];
  const digitalIds = order.seller_orders
    .filter((so) => PAID.includes(so.status))
    .flatMap((so) => so.order_items.filter((i) => i.department === "digital" && i.listing_id).map((i) => i.listing_id as string));
  const files = (await getListingFiles(supabase, digitalIds)).map((f) => ({ ...f, size: formatBytes(f.size_bytes) }));
  const completedItemIds = order.seller_orders.filter((so) => so.status === "completed").flatMap((so) => so.order_items.map((i) => i.id));
  const myReviews = await getMyReviews(supabase, completedItemIds);
  return data(
    {
      headerUser,
      order,
      files,
      myReviews,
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
  if (intent === "review") {
    const itemId = String(form.get("itemId") ?? "");
    const stars = Number(form.get("stars"));
    const comment = String(form.get("comment") ?? "").slice(0, 1000);
    if (!UUID.test(itemId)) return data({ message: "Unknown item." }, { status: 400, headers });
    const { error } = await supabase.rpc("submit_review", { target_item: itemId, stars, review_text: comment || null });
    return data({ message: error ? reviewErrorMessage(error.message) : "⭐ Thank you! Your review is published." }, { headers });
  }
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
  const { headerUser, order, files, myReviews, payUrl, canRetry } = loaderData;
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
                <span className="flex items-center gap-3">
                  {so.stores && (
                    <Form method="post" action="/messages/start">
                      <input type="hidden" name="storeId" value={so.stores.id} />
                      <input type="hidden" name="orderId" value={so.id} />
                      <button className="text-xs font-semibold text-brand-700 hover:underline">💬 Message seller</button>
                    </Form>
                  )}
                  {["paid", "processing", "shipped", "delivered", "completed"].includes(so.status) && (
                    <a href={`/disputes/new?so=${so.id}`} className="text-xs font-semibold text-slate-600 hover:underline">⚖️ Report a problem</a>
                  )}
                  <a href={`/help/contact?order=${so.id}`} className="text-xs font-semibold text-slate-600 hover:underline">🆘 Get help</a>
                  <span className="text-xs font-semibold text-brand-800">{SELLER_STATUS[so.status] ?? so.status}</span>
                </span>
              </header>
              <ul className="divide-y divide-brand-50 px-5">
                {so.order_items.map((it, i) => {
                  const itemFiles = files.filter((f) => f.listing_id === it.listing_id);
                  return (
                    <li key={i} className="py-3 text-sm">
                      <div className="flex justify-between gap-4">
                        <span>{it.quantity} × {it.title}</span>
                        <span className="shrink-0 font-medium">{money(it.line_total_minor)}</span>
                      </div>
                      {itemFiles.length > 0 && (
                        <ul className="mt-2 space-y-2">
                          {itemFiles.map((f) => (
                            <li key={f.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-brand-50 px-3 py-2">
                              <span className="min-w-0 flex-1 truncate">📄 {f.file_name} <span className="text-xs text-slate-500">({f.size})</span></span>
                              {/* reloadDocument: the browser follows the redirect to the file */}
                              <Form method="post" action={`/download/${f.id}`} reloadDocument>
                                <button className="rounded-full bg-brand-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-600">⬇ Download</button>
                              </Form>
                            </li>
                          ))}
                        </ul>
                      )}
                      {so.status === "completed" && (() => {
                        const mine = myReviews.find((r) => r.order_item_id === it.id);
                        return (
                          <details className="mt-2 rounded-xl border border-gold-200 bg-gold-50 px-3 py-2" open={!mine}>
                            <summary className="cursor-pointer text-sm font-semibold text-gold-900">
                              {mine ? <>Your review: <Stars rating={mine.rating} size="text-sm" /> · Edit</> : "⭐ Rate this item"}
                            </summary>
                            <Form method="post" className="mt-3 space-y-3">
                              <input type="hidden" name="itemId" value={it.id} />
                              <StarInput defaultValue={mine?.rating ?? 0} />
                              <textarea
                                name="comment"
                                rows={2}
                                maxLength={1000}
                                defaultValue={mine?.comment ?? ""}
                                placeholder="What did you like? Was it as described? (optional)"
                                className="w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100"
                              />
                              <button name="intent" value="review" className="rounded-full bg-brand-700 px-4 py-1.5 text-sm font-semibold text-white hover:bg-brand-600">
                                {mine ? "Update review" : "Publish review"}
                              </button>
                              {mine?.seller_reply && <p className="text-xs text-slate-600">Seller replied: “{mine.seller_reply}”</p>}
                            </Form>
                          </details>
                        );
                      })()}
                      {it.department === "digital" && itemFiles.length === 0 && order.status === "paid" && (
                        <p className="mt-1 text-xs text-gold-800">The seller hasn't uploaded the file yet. Use “💬 Message seller” above to ask them.</p>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="border-t border-brand-50 px-5 py-2 text-right text-sm text-slate-600">Subtotal {money(so.subtotal_minor)}</p>
              {so.refunded_minor > 0 && (
                <p className="px-5 pb-2 text-right text-sm font-semibold text-brand-700">💸 Refunded {money(so.refunded_minor)}</p>
              )}
              {so.discount_minor > 0 && (
                <p className="px-5 pb-2 text-right text-sm font-semibold text-brand-700">🏷️ Code {so.coupon_code}: −{money(so.discount_minor)}</p>
              )}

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
          <span>Total{order.voucher_discount_minor > 0 && <span className="ml-2 text-sm font-semibold text-gold-300">🎁 reward −{money(order.voucher_discount_minor)}</span>}</span>
          <span>
            {money(order.total_minor)}
            {order.refunded_minor > 0 && <span className="block text-right text-sm font-semibold text-gold-300">−{money(order.refunded_minor)} refunded</span>}
          </span>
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
