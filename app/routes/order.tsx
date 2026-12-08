import { data, Form, redirect, useSearchParams } from "react-router";
import type { Route } from "./+types/order";
import { onlinePaymentReady } from "../modules/payments/gateways.server";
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
import { formatDateTime, formatTime } from "../lib/format";
import { useLocale, useT, useTx } from "../i18n/useT";
import { directPaymentErrorKey, getOrderPaymentAccounts } from "../modules/payments/settings.server";
import { methodName } from "../modules/payments/settings";
import { handleDeliveryAction, loadDeliveriesFor } from "../modules/delivery/delivery.server";
import { CourierPanel } from "../components/CourierPanel";
import { useAutoRefresh } from "../components/DeliveryMap";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Order ${loaderData?.order.order_number ?? ""} — Marzeneb` }, { name: "robots", content: "noindex" }];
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
  // "Pay each other": the sellers' accounts, only while something is still unpaid
  const [courier, onlineFee] = await Promise.all([
    loadDeliveriesFor(supabase, user.id, { orderId: order.id }),
    onlinePaymentReady(supabase),
  ]);
  const accounts = order.payment_mode === "direct" && order.status === "pending_payment" ? await getOrderPaymentAccounts(supabase, order.id) : [];
  return data(
    {
      headerUser,
      order,
      files,
      myReviews,
      accounts,
      courier,
      payUrl: latest && latest.status === "initiated" ? mockPaymentProvider.checkoutUrl(latest.id) : null,
      canRetry: order.status === "pending_payment" && (!latest || latest.status !== "initiated"),
      // Online payment (Chapa / card / PayPal) — the page lists only gateways that are switched on
      gatewayPayUrl: order.payment_mode === "platform" && order.status === "pending_payment" ? `/pay/order/${order.id}` : null,
      onlineFee,
      feePaid: new URL(request.url).searchParams.get("fee") === "paid",
      paymentNotice: ["pending", "failed", "late"].includes(new URL(request.url).searchParams.get("payment") ?? "") ? (new URL(request.url).searchParams.get("payment") as "pending" | "failed" | "late") : null,
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const intent = form.get("intent");
  const deliveryResult = await handleDeliveryAction(supabase, form);
  if (deliveryResult && "redirect" in deliveryResult && deliveryResult.redirect) throw redirect(deliveryResult.redirect, { headers });
  if (deliveryResult) return data({ message: deliveryResult.key }, { status: deliveryResult.ok ? 200 : 400, headers });
  if (intent === "review") {
    const itemId = String(form.get("itemId") ?? "");
    const stars = Number(form.get("stars"));
    const comment = String(form.get("comment") ?? "").slice(0, 1000);
    if (!UUID.test(itemId)) return data({ message: "order.unknown_item" }, { status: 400, headers });
    const { error } = await supabase.rpc("submit_review", { target_item: itemId, stars, review_text: comment || null });
    return data({ message: error ? reviewErrorMessage(error.message) : "order.review_published" }, { headers });
  }
  if (intent === "confirm") {
    const sellerOrderId = String(form.get("sellerOrderId") ?? "");
    const ok = UUID.test(sellerOrderId) && (await confirmReceived(supabase, sellerOrderId));
    return data({ message: ok ? "order.confirmed" : "order.confirm_failed" }, { headers });
  }
  if (intent === "report-payment") {
    const sellerOrderId = String(form.get("sellerOrderId") ?? "");
    const method = String(form.get("method") ?? "").slice(0, 40);
    const reference = String(form.get("reference") ?? "").trim().slice(0, 60);
    if (!UUID.test(sellerOrderId)) return data({ message: "order.unknown_item" }, { status: 400, headers });
    const { error } = await supabase.rpc("buyer_report_direct_payment", { target_seller_order: sellerOrderId, paid_with: method, reference });
    return data({ message: error ? directPaymentErrorKey(error.message) : "order.direct_reported_ok" }, { status: error ? 400 : 200, headers });
  }
  if (intent === "retry") {
    const { data: paymentId, error } = await supabase.rpc("retry_payment", { target_order: params.id });
    if (!error && paymentId) throw redirect(mockPaymentProvider.checkoutUrl(paymentId as string), { headers });
    return data({ message: "order.retry_failed" }, { headers });
  }
  if (intent === "cancel") {
    const { error } = await supabase.rpc("cancel_unpaid_order", { target_order: params.id });
    return data({ message: error ? "order.cancel_failed" : "order.cancelled_ok" }, { headers });
  }
  return data({ message: "common.unknown_action" }, { status: 400, headers });
}

const ORDER_STATUS_STYLE = {
  pending_payment: "bg-gold-100 text-gold-900",
  paid: "bg-brand-50 text-brand-800",
  cancelled: "bg-slate-100 text-slate-700",
} as const;

// Banner after returning from the payment page (?payment=…). Text: "order.banner_<name>"
const BANNER_STYLE: Record<string, string> = {
  paid: "bg-brand-50 text-brand-800",
  failed: "bg-red-50 text-red-800",
  cancelled: "bg-slate-100 text-slate-700",
  unchanged: "bg-slate-100 text-slate-700",
  error: "bg-red-50 text-red-800",
};

export default function OrderPage({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, order, files, myReviews, accounts, courier, payUrl, canRetry, gatewayPayUrl, paymentNotice, onlineFee, feePaid } = loaderData;
  useAutoRefresh(courier.deliveries.some((d) => ["accepted", "picked_up", "arrived"].includes(d.status)), 30000);
  const direct = order.payment_mode === "direct";
  // In "pay each other" mode only parts the buyer hasn't reported paying can be cancelled
  const canCancel = !direct || order.seller_orders.some((so) => so.status === "awaiting_payment" && (so.direct_status === "awaiting" || so.direct_status === "rejected"));
  const [params] = useSearchParams();
  const t = useT();
  const tx = useTx();
  const locale = useLocale();
  const bannerName = params.get("payment") ?? "";
  const bannerStyle = BANNER_STYLE[bannerName];
  const money = (m: number) => formatMoney({ amountMinor: m, currency: order.currency });
  const expires = formatTime(order.expires_at, locale);

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        {feePaid && <p role="status" className="mb-6 rounded-xl bg-brand-50 p-4 text-sm font-medium text-brand-800">{t("delivery.fee_paid_thanks")}</p>}
        {paymentNotice && <p role="alert" className="mb-6 rounded-xl bg-gold-50 p-4 text-sm font-medium text-gold-900">{t(`pay.notice_${paymentNotice}`)}</p>}
        {params.get("placed") === "1" && direct && !actionData && (
          <p role="status" className="mb-6 rounded-xl bg-brand-50 p-4 text-sm font-medium text-brand-800">{t("order.banner_placed_direct")}</p>
        )}
        {bannerStyle && !actionData && <p role="status" className={`mb-6 rounded-xl p-4 text-sm font-medium ${bannerStyle}`}>{tx(`order.banner_${bannerName}`)}</p>}
        {actionData?.message && <p role="status" className="mb-6 rounded-xl bg-slate-100 p-4 text-sm">{tx(actionData.message)}</p>}

        <a href="/orders" className="text-sm font-semibold text-brand-700">{t("order.back")}</a>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-slate-500">{t("order.order")}</p>
            <h1 className="text-2xl font-bold text-ink">{order.order_number}</h1>
          </div>
          <span className={`rounded-full px-4 py-1.5 text-sm font-bold ${ORDER_STATUS_STYLE[order.status]}`}>{t(`ostatus.${order.status}`)}</span>
        </div>
        <p className="mt-1 text-sm text-slate-600">{t("order.placed", { date: formatDateTime(order.created_at, locale) })}</p>

        {order.status === "pending_payment" && (
          <div className="mt-6 flex flex-wrap items-center gap-3 rounded-2xl border border-gold-300 bg-gold-50 p-4">
            <p className="flex-1 text-sm text-gold-900">
              {direct ? t("order.direct_pay_before", { time: formatDateTime(order.expires_at, locale) }) : t("order.pay_before", { time: expires })}
            </p>
            {payUrl && <a href={payUrl} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600">{t("order.pay_now")}</a>}
            {gatewayPayUrl && <a href={gatewayPayUrl} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600">💳 {t("pay.online")}</a>}
            {canRetry && (
              <Form method="post"><button name="intent" value="retry" className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600">{t("order.retry")}</button></Form>
            )}
            {canCancel && <Form method="post" onSubmit={(e) => { if (!confirm(t("order.cancel_confirm"))) e.preventDefault(); }}>
              <button name="intent" value="cancel" className="rounded-full px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">{t("order.cancel")}</button>
            </Form>}
          </div>
        )}

        {/* One section per seller */}
        <div className="mt-8 space-y-4">
          {order.seller_orders.map((so) => (
            <section key={so.id} className="overflow-hidden rounded-2xl border border-brand-100 bg-white">
              <header className="flex flex-wrap items-center justify-between gap-2 bg-cream px-5 py-3">
                <span className="font-semibold text-ink">🏪 {so.stores?.name ?? t("orders.seller")}</span>
                <span className="flex items-center gap-3">
                  {so.stores && (
                    <Form method="post" action="/messages/start">
                      <input type="hidden" name="storeId" value={so.stores.id} />
                      <input type="hidden" name="orderId" value={so.id} />
                      <button className="text-xs font-semibold text-brand-700 hover:underline">{t("order.message_seller")}</button>
                    </Form>
                  )}
                  {["paid", "processing", "shipped", "delivered", "completed"].includes(so.status) && (
                    <a href={`/disputes/new?so=${so.id}`} className="text-xs font-semibold text-slate-600 hover:underline">{t("order.report_problem")}</a>
                  )}
                  <a href={`/help/contact?order=${so.id}`} className="text-xs font-semibold text-slate-600 hover:underline">{t("order.get_help")}</a>
                  <span className="text-xs font-semibold text-brand-800">{tx(`sostatus.${so.status}`)}</span>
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
                                <button className="rounded-full bg-brand-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-600">{t("order.download")}</button>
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
                              {mine ? <>{t("order.your_review")} <Stars rating={mine.rating} size="text-sm" /> · {t("order.edit")}</> : t("order.rate_item")}
                            </summary>
                            <Form method="post" className="mt-3 space-y-3">
                              <input type="hidden" name="itemId" value={it.id} />
                              <StarInput defaultValue={mine?.rating ?? 0} />
                              <textarea
                                name="comment"
                                rows={2}
                                maxLength={1000}
                                defaultValue={mine?.comment ?? ""}
                                placeholder={t("order.review_placeholder")}
                                className="w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100"
                              />
                              <button name="intent" value="review" className="rounded-full bg-brand-700 px-4 py-1.5 text-sm font-semibold text-white hover:bg-brand-600">
                                {mine ? t("order.update_review") : t("order.publish_review")}
                              </button>
                              {mine?.seller_reply && <p className="text-xs text-slate-600">{t("order.seller_replied", { reply: mine.seller_reply })}</p>}
                            </Form>
                          </details>
                        );
                      })()}
                      {it.department === "digital" && itemFiles.length === 0 && order.status === "paid" && (
                        <p className="mt-1 text-xs text-gold-800">{t("order.no_file_yet")}</p>
                      )}
                    </li>
                  );
                })}
              </ul>
              {so.order_items.some((i) => i.department === "digital") && !so.download_approved_at && ["paid", "processing", "shipped", "delivered"].includes(so.status) && (() => {
                const paidAt = so.seller_order_events.find((e) => e.status === "paid")?.created_at;
                const deadline = paidAt ? new Date(new Date(paidAt).getTime() + 48 * 3600 * 1000) : null;
                const late = deadline !== null && deadline.getTime() < Date.now();
                return (
                  <p className={`border-t px-5 py-3 text-sm ${late ? "border-red-100 bg-red-50 text-red-800" : "border-gold-200 bg-gold-50 text-gold-900"}`}>
                    {late ? t("order.download_late") : t("order.download_waiting", { time: deadline ? formatDateTime(deadline.toISOString(), locale) : "48 h" })}
                  </p>
                );
              })()}
              <p className="border-t border-brand-50 px-5 py-2 text-end text-sm text-slate-600">{t("order.subtotal", { amount: money(so.subtotal_minor) })}</p>
              {so.refunded_minor > 0 && (
                <p className="px-5 pb-2 text-end text-sm font-semibold text-brand-700">{t("order.refunded", { amount: money(so.refunded_minor) })}</p>
              )}
              {so.discount_minor > 0 && (
                <p className="px-5 pb-2 text-end text-sm font-semibold text-brand-700">{t("order.code_discount", { code: so.coupon_code ?? "", amount: money(so.discount_minor) })}</p>
              )}

              {direct && so.status === "awaiting_payment" && (() => {
                const mine = accounts.filter((a) => a.seller_order_id === so.id);
                const owed = so.subtotal_minor - so.discount_minor;
                return (
                  <div className="border-t border-gold-200 bg-gold-50 px-5 py-4 text-sm">
                    <p className="font-semibold text-ink">{t("order.direct_title")}</p>
                    <p className="mt-1 text-lg font-bold text-brand-800">{t("order.direct_amount", { amount: money(owed) })}</p>
                    {so.direct_status === "reported" ? (
                      <p className="mt-2 rounded-xl bg-white p-3 text-slate-700">
                        {t("order.direct_reported", { method: methodName(so.direct_method ?? "", mine.find((a) => a.method === so.direct_method)?.provider_name), reference: so.direct_reference ?? "" })}
                      </p>
                    ) : (
                      <>
                        {so.direct_status === "rejected" && (
                          <p className="mt-2 rounded-xl bg-red-50 p-3 text-red-800">{t("order.direct_rejected", { note: so.direct_seller_note ?? "" })}</p>
                        )}
                        {mine.length === 0 ? (
                          <p className="mt-2 text-red-800">{t("order.direct_no_accounts")}</p>
                        ) : (
                          <>
                            <p className="mt-2 text-slate-700">{t("order.direct_accounts")}</p>
                            <ul className="mt-2 space-y-2">
                              {mine.map((a, i) => (
                                <li key={i} className="rounded-xl bg-white px-3 py-2 ring-1 ring-gold-200">
                                  <span className="font-semibold text-ink">{methodName(a.method, a.provider_name)}</span>
                                  <span className="block select-all font-mono text-base text-ink" dir="ltr">{a.account_number}</span>
                                  <span className="text-xs text-slate-600">{a.account_name}</span>
                                </li>
                              ))}
                            </ul>
                            <Form method="post" className="mt-3 grid gap-3 sm:grid-cols-[auto_1fr_auto] sm:items-end">
                              <input type="hidden" name="sellerOrderId" value={so.id} />
                              <div>
                                <label htmlFor={`m-${so.id}`} className="block text-xs font-medium text-ink">{t("order.direct_method")}</label>
                                <select id={`m-${so.id}`} name="method" defaultValue={so.direct_method ?? mine[0].method} className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm">
                                  {[...new Map(mine.map((a) => [a.method, a])).values()].map((a) => (
                                    <option key={a.method} value={a.method}>{methodName(a.method, a.provider_name)}</option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label htmlFor={`r-${so.id}`} className="block text-xs font-medium text-ink">{t("order.direct_reference")}</label>
                                <input id={`r-${so.id}`} name="reference" required minLength={4} maxLength={60} dir="ltr" autoComplete="off"
                                  className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 font-mono text-sm" />
                              </div>
                              <button name="intent" value="report-payment" className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600">
                                {t("order.direct_submit")}
                              </button>
                            </Form>
                            <p className="mt-2 text-xs text-slate-600">{t("order.direct_reference_hint")}</p>
                          </>
                        )}
                        <p className="mt-2 text-xs font-medium text-gold-900">{t("order.direct_safety")}</p>
                      </>
                    )}
                  </div>
                );
              })()}
              {direct && so.direct_status === "confirmed" && (
                <p className="border-t border-brand-50 px-5 py-2 text-sm text-brand-800">{t("order.direct_confirmed")}</p>
              )}

              {so.tracking_note && (
                <p className="border-t border-brand-50 bg-brand-50 px-5 py-2 text-sm text-brand-800">🚚 {so.tracking_note}</p>
              )}

              {(() => {
                const d = courier.deliveries.find((x) => x.seller_order_id === so.id);
                return d ? <CourierPanel role="buyer" delivery={d} card={courier.cards[d.id] ?? null} myRating={courier.ratings.find((r) => r.delivery_id === d.id) ?? null} onlineFee={onlineFee} /> : null;
              })()}

              {(so.status === "shipped" || so.status === "delivered") && !courier.deliveries.some((x) => x.seller_order_id === so.id && x.status !== "cancelled") && (
                <Form method="post" className="flex flex-wrap items-center justify-between gap-3 border-t border-gold-200 bg-gold-50 px-5 py-3">
                  <input type="hidden" name="sellerOrderId" value={so.id} />
                  <span className="text-sm text-gold-900">{t("order.got_everything")}</span>
                  <button name="intent" value="confirm" className="rounded-full bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600">
                    {t("order.received")}
                  </button>
                </Form>
              )}

              {so.seller_order_events.length > 1 && (
                <details className="border-t border-brand-50 px-5 py-3">
                  <summary className="cursor-pointer text-sm font-semibold text-brand-700">{t("order.history")}</summary>
                  <div className="mt-4">
                    <OrderTimeline events={so.seller_order_events} />
                  </div>
                </details>
              )}
            </section>
          ))}
        </div>

        {order.service_fee_minor > 0 && (
          <p className="mt-4 px-1 text-end text-sm text-slate-600">{t("order.service_fee", { amount: money(order.service_fee_minor) })}</p>
        )}
        <div className="mt-4 flex justify-between rounded-2xl bg-brand-700 p-5 text-lg font-bold text-white">
          <span>{t("common.total")}{order.voucher_discount_minor > 0 && <span className="ms-2 text-sm font-semibold text-gold-300">{t("order.reward", { amount: money(order.voucher_discount_minor) })}</span>}</span>
          <span>
            {money(order.total_minor)}
            {order.refunded_minor > 0 && <span className="block text-end text-sm font-semibold text-gold-300">{t("order.refunded_total", { amount: money(order.refunded_minor) })}</span>}
          </span>
        </div>

        <section className="mt-6 grid gap-4 rounded-2xl border border-brand-100 bg-white p-5 text-sm sm:grid-cols-2">
          <div>
            <p className="font-semibold text-ink">{t("order.contact")}</p>
            <p className="mt-1 text-slate-600">{order.contact_name}<br /><span dir="ltr">{order.contact_phone}</span></p>
          </div>
          {order.ship_address && (
            <div>
              <p className="font-semibold text-ink">{t("order.delivery")}</p>
              <p className="mt-1 text-slate-600">{order.ship_address}<br />{order.ship_city}</p>
            </div>
          )}
          {order.buyer_note && <p className="text-slate-600 sm:col-span-2">{t("order.note", { note: order.buyer_note })}</p>}
        </section>

        {!direct && <p className="mt-6 text-xs text-slate-500">
          {t("order.attempts", {
            list: [...order.payments].reverse().map((p) => tx(`pstatus.${p.status}`)).join(" → ") || t("order.attempts_none"),
          })}
        </p>}
      </main>
      <SiteFooter />
    </div>
  );
}

export function ErrorBoundary() {
  const t = useT();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">{t("order.not_found")}</h1>
      <a href="/" className="mt-6 font-semibold text-brand-700">{t("common.back_home")}</a>
    </div>
  );
}
