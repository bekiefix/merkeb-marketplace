import { useEffect, useState } from "react";
import { data, Form, redirect, useFetcher, useNavigation } from "react-router";
import type { Route } from "./+types/checkout";
import { SiteHeader } from "../components/SiteHeader";
import { FormField } from "../components/FormField";
import { readVisitSource } from "../lib/visit-source";
import { readAffiliate } from "../lib/affiliate-visit";
import { getMarket } from "../modules/market/market.server";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { getCart } from "../modules/shop/cart.server";
import { placeOrder, readCheckoutForm, translateCheckoutError, type CheckoutErrors } from "../modules/shop/orders.server";
import { serverT } from "../modules/i18n/locale.server";
import { useLocale, useT, useTx } from "../i18n/useT";
import { formatDate } from "../lib/format";
import { couponErrorText } from "../modules/shop/coupon-form";
import { listUsableVouchers } from "../modules/referrals/referrals.server";
import { mockPaymentProvider } from "../modules/payments/provider.server";
import { ETHIOPIAN_CITIES } from "../modules/catalog/store-form";
import { formatMoney } from "../lib/money";
import { getPaymentSettings } from "../modules/payments/settings.server";
import { serviceFeeMinor } from "../modules/payments/settings";
import { getDeliverySettings } from "../modules/delivery/delivery.server";
import { readPoint } from "../modules/delivery/delivery";
import { MapPicker } from "../components/DeliveryMap";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Checkout — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/checkout", { headers });
  const [cart, { data: profile }, vouchers, payment, delivery] = await Promise.all([
    getCart(supabase, user.id),
    supabase.from("profiles").select("display_name, phone").eq("id", user.id).maybeSingle(),
    listUsableVouchers(supabase),
    getPaymentSettings(supabase),
    getDeliverySettings(supabase),
  ]);
  if (cart.groups.length === 0 || cart.hasProblems) throw redirect("/cart", { headers });
  // Not available in this country (yet); buyers abroad pay only through Marzeneb's gateway
  const market = await getMarket(request);
  if (!market.canBuy || (market.country !== "ET" && payment.mode !== "platform")) throw redirect("/cart", { headers });
  const needsShipping = cart.groups.some((g) => g.lines.some((l) => l.department === "physical"));
  return data(
    // Marzeneb rewards can't be used when buyers pay sellers directly
    { headerUser, cart, needsShipping, vouchers: payment.mode === "direct" ? [] : vouchers, payment, courierEnabled: delivery.enabled, defaults: { name: profile?.display_name ?? "", phone: profile?.phone ?? "" } },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

type FeeEstimate = { storeId: string; storeName: string; hasPickup: boolean; km: number | null; feeMinor: number | null; tooFar: boolean };

type CouponPreview = {
  code: string;
  error: string | null;
  lines: { storeId: string; storeName: string; discountMinor: number; problem: string | null }[];
  totalDiscountMinor: number;
};

const CODE = /^[A-Z0-9]{4,20}$/;

export async function action({ request }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const t = serverT(request);
  const market = await getMarket(request);
  if (!market.canBuy || (market.country !== "ET" && (await getPaymentSettings(supabase)).mode !== "platform")) {
    return data({ errors: { form: t("market.cant_buy") } as CheckoutErrors }, { status: 403, headers });
  }

  // "Apply" button: ask the database what this code takes off (nothing is saved)
  if (form.get("intent") === "preview-coupon") {
    const code = String(form.get("coupon") ?? "").trim().toUpperCase();
    const preview: CouponPreview = { code, error: null, lines: [], totalDiscountMinor: 0 };
    if (!CODE.test(code)) {
      preview.error = t("checkout.code_format");
    } else {
      const { data: rows, error } = await supabase.rpc("preview_coupon", { coupon_code: code });
      if (error) preview.error = couponErrorText(error.message, t) ?? t("checkout.code_check_failed");
      else {
        type Row = { store_id: string; store_name: string; discount_minor: number; problem: string | null };
        preview.lines = ((rows as Row[] | null) ?? []).map((r) => ({
          storeId: r.store_id,
          storeName: r.store_name,
          discountMinor: Number(r.discount_minor),
          problem: r.problem ? couponErrorText(r.problem, t) : null,
        }));
        preview.totalDiscountMinor = preview.lines.reduce((sum, l) => sum + l.discountMinor, 0);
        if (preview.totalDiscountMinor === 0) preview.error = preview.lines.find((l) => l.problem)?.problem ?? t("checkout.code_no_discount");
      }
    }
    return data({ preview }, { headers });
  }

  // Courier fee estimate for the pin the buyer dropped (nothing is saved)
  if (form.get("intent") === "estimate-delivery") {
    const point = readPoint(form, "drop");
    if (!point) return data({ estimate: [] as FeeEstimate[] }, { headers });
    const { data: rows } = await supabase.rpc("estimate_courier_fees", { drop_lat: point.lat, drop_lng: point.lng });
    type Row = { store_id: string; store_name: string; has_pickup: boolean; distance_km: number | null; fee_minor: number | null; too_far: boolean };
    const estimate: FeeEstimate[] = ((rows as Row[] | null) ?? []).map((r) => ({
      storeId: r.store_id, storeName: r.store_name, hasPickup: r.has_pickup,
      km: r.distance_km === null ? null : Number(r.distance_km), feeMinor: r.fee_minor === null ? null : Number(r.fee_minor), tooFar: r.too_far,
    }));
    return data({ estimate }, { headers });
  }

  const cart = await getCart(supabase, user.id);
  const needsShipping = cart.groups.some((g) => g.lines.some((l) => l.department === "physical"));
  const { values, errors } = readCheckoutForm(form, needsShipping);
  if (Object.keys(errors).length) return data({ errors }, { status: 400, headers });
  const wantsCourier = needsShipping && form.get("delivery") === "courier";
  const drop = wantsCourier ? readPoint(form, "drop") : null;
  if (wantsCourier && !drop) return data({ errors: { form: t("checkout.err_drop") } as CheckoutErrors }, { status: 400, headers });

  // The database checks the code again and calculates the real price
  const coupon = String(form.get("coupon") ?? "").trim().toUpperCase();
  const voucher = String(form.get("voucher") ?? "");
  const result = await placeOrder(
    supabase,
    values,
    CODE.test(coupon) ? coupon : null,
    /^[0-9a-f-]{36}$/i.test(voucher) ? voucher : null,
    drop,
  );
  if (result.ok) {
    // Where the buyer came from (e.g. "facebook"), kept by their browser for this visit
    const src = String(form.get("src") ?? "");
    if (/^[a-z0-9._-]{1,40}$/.test(src)) await supabase.rpc("set_order_source", { target: result.order_id, src });
    await supabase.rpc("set_order_country", { target: result.order_id, country: market.country }); // before 0046: ignored
    // An affiliate's video or link the buyer opened recently (the database checks the time window and the tagged products)
    const aff = String(form.get("aff") ?? "");
    const affAt = Number(form.get("aff_at") ?? "");
    const affVideo = String(form.get("aff_video") ?? "");
    if (/^[a-z0-9_]{3,30}$/.test(aff) && Number.isFinite(affAt) && affAt > 0) {
      await supabase.rpc("set_order_affiliate", {
        target_order: result.order_id, aff_handle: aff, seen_at: new Date(affAt).toISOString(),
        via_video: /^[0-9a-f-]{36}$/i.test(affVideo) ? affVideo : null,
      });
    }
  }
  if (!result.ok) {
    const cartLink = /CART_EMPTY|OUT_OF_STOCK|ITEM_UNAVAILABLE|OWN_LISTING/.test(result.code);
    return data({ errors: { form: translateCheckoutError(result.code, t) } as CheckoutErrors, cartLink }, { status: 400, headers });
  }

  // "Pay each other": no Marzeneb payment — the order page shows the sellers' accounts
  if (!result.payment_id) throw redirect(`/orders/${result.order_id}?placed=1`, { headers });
  // Hand over to the payment page (test databases: the simulated payment page)
  throw redirect(mockPaymentProvider.checkoutUrl(result.payment_id), { headers });
}

export default function Checkout({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, cart, needsShipping, vouchers, payment, courierEnabled, defaults } = loaderData;
  const [deliveryChoice, setDeliveryChoice] = useState<"seller" | "courier">("seller");
  const estimateFetcher = useFetcher<{ estimate: FeeEstimate[] }>();
  const estimate = deliveryChoice === "courier" ? estimateFetcher.data?.estimate ?? null : null;
  const courierTotal = estimate?.reduce((s, e) => s + (e.feeMinor ?? 0), 0) ?? 0;
  function estimateFor(p: { lat: number; lng: number }) {
    const fd = new FormData();
    fd.set("intent", "estimate-delivery");
    fd.set("dropLat", String(p.lat));
    fd.set("dropLng", String(p.lng));
    estimateFetcher.submit(fd, { method: "post" });
  }
  const direct = payment.mode === "direct";
  const errors: CheckoutErrors = (actionData && "errors" in actionData ? actionData.errors : undefined) ?? {};
  const busy = useNavigation().state === "submitting";
  const t = useT();
  const tx = useTx();
  const locale = useLocale();
  const cartLink = Boolean(actionData && "cartLink" in actionData && actionData.cartLink);
  const couponFetcher = useFetcher<{ preview: CouponPreview }>();
  const [couponText, setCouponText] = useState("");
  const preview = couponFetcher.data?.preview;
  // Only a code that previewed successfully (and wasn't edited since) is sent with the order
  const applied = preview && !preview.error && preview.code === couponText.trim().toUpperCase() ? preview : null;
  const afterCoupon = cart.totalMinor - (applied?.totalDiscountMinor ?? 0);
  // Marzeneb reward: the database checks it again when the order is placed
  const [voucherId, setVoucherId] = useState("");
  const chosen = vouchers.find((v) => v.id === voucherId && afterCoupon >= v.min_order_minor);
  const rewardMinor = chosen ? Math.max(0, Math.min(chosen.amount_minor, afterCoupon - 100)) : 0;
  const goodsTotal = afterCoupon - rewardMinor;
  // Same formula as the database (it calculates the real fee again)
  const feeMinor = serviceFeeMinor(goodsTotal, payment);
  const totalAfter = goodsTotal + feeMinor;
  const discountFor = (storeId: string) => applied?.lines.find((l) => l.storeId === storeId && l.discountMinor > 0);

  function applyCoupon() {
    const fd = new FormData();
    fd.set("intent", "preview-coupon");
    fd.set("coupon", couponText);
    couponFetcher.submit(fd, { method: "post" });
  }

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10">
        <a href="/cart" className="text-sm font-semibold text-brand-700"><span className="inline-block rtl:rotate-180">←</span> {t("checkout.back")}</a>
        <h1 className="mt-3 text-3xl font-bold text-ink">{t("checkout.title")}</h1>

        <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_340px]">
          <Form method="post" className="space-y-5 rounded-2xl border border-brand-100 bg-white p-6" noValidate>
            <VisitSourceInput />
            <AffiliateInput />
            {errors.form && (
              <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
                {errors.form} {cartLink && <a href="/cart" className="font-semibold underline">{t("checkout.go_cart")}</a>}
              </p>
            )}
            <h2 className="text-lg font-bold text-ink">{needsShipping ? t("checkout.contact_delivery") : t("checkout.contact")}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={t("checkout.name")} name="name" autoComplete="name" defaultValue={defaults.name} error={tx(errors.name)} />
              <FormField label={t("checkout.phone")} name="phone" type="tel" autoComplete="tel" defaultValue={defaults.phone} error={tx(errors.phone)} hint={t("checkout.phone_hint")} />
            </div>
            {needsShipping && (
              <>
                <div>
                  <label htmlFor="city" className="block text-sm font-medium text-ink">{t("checkout.city")}</label>
                  <input
                    id="city"
                    name="city"
                    list="cities"
                    autoComplete="address-level2"
                    className={`mt-1 w-full rounded-xl border bg-white px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100 ${errors.city ? "border-red-400" : "border-brand-200"}`}
                  />
                  <datalist id="cities">{ETHIOPIAN_CITIES.map((c) => <option key={c} value={c} />)}</datalist>
                  {errors.city && <p className="mt-1 text-xs text-red-700">{tx(errors.city)}</p>}
                </div>
                <FormField label={t("checkout.address")} name="address" autoComplete="street-address" error={tx(errors.address)} hint={t("checkout.address_hint")} />
              </>
            )}
            {needsShipping && courierEnabled && (
              <fieldset>
                <legend className="text-sm font-medium text-ink">{t("checkout.delivery_choice")}</legend>
                <div className="mt-1 grid gap-2 sm:grid-cols-2">
                  {(["seller", "courier"] as const).map((v) => (
                    <label key={v} className={`cursor-pointer rounded-xl border px-4 py-3 text-sm ${deliveryChoice === v ? "border-brand-700 bg-brand-50" : "border-brand-100"}`}>
                      <span className="flex items-center gap-2 font-semibold text-ink">
                        <input type="radio" name="delivery" value={v} checked={deliveryChoice === v} onChange={() => setDeliveryChoice(v)} />
                        {v === "seller" ? t("checkout.delivery_seller") : t("checkout.delivery_courier")}
                      </span>
                      <span className="mt-1 block text-xs text-slate-600">{v === "seller" ? t("checkout.delivery_seller_hint") : t("checkout.delivery_courier_hint")}</span>
                    </label>
                  ))}
                </div>
                {deliveryChoice === "courier" && (
                  <div className="mt-3 space-y-2">
                    <p className="text-sm font-medium text-ink">{t("checkout.delivery_pin")}</p>
                    <MapPicker
                      name="drop"
                      onChange={estimateFor}
                      texts={{ useMyLocation: t("checkout.delivery_use_location"), locating: t("checkout.delivery_locating"), noLocation: t("checkout.delivery_no_location"), mapLabel: t("checkout.delivery_pin") }}
                    />
                    {estimate === null && <p className="text-xs text-slate-500">{t("checkout.delivery_pin_needed")}</p>}
                    {estimate?.map((e) => (
                      <p key={e.storeId} className={`text-sm ${e.hasPickup && !e.tooFar ? "text-slate-700" : "text-red-700"}`}>
                        {!e.hasPickup
                          ? t("checkout.delivery_no_pickup", { store: e.storeName })
                          : e.tooFar
                            ? t("checkout.delivery_too_far", { store: e.storeName, km: String(e.km ?? "") })
                            : t("checkout.delivery_fee_line", { store: e.storeName, km: String(e.km ?? ""), amount: formatMoney({ amountMinor: e.feeMinor ?? 0, currency: cart.currency }) })}
                      </p>
                    ))}
                    {courierTotal > 0 && <p className="rounded-xl bg-gold-50 p-3 text-xs text-gold-900">{t("checkout.delivery_fee_note")}</p>}
                  </div>
                )}
              </fieldset>
            )}
            <div>
              <label htmlFor="note" className="block text-sm font-medium text-ink">{t("checkout.note")}</label>
              <textarea id="note" name="note" rows={2} maxLength={300} className="mt-1 w-full rounded-xl border border-brand-200 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100" />
              {errors.note && <p className="mt-1 text-sm text-red-700">{tx(errors.note)}</p>}
            </div>

            {/* Discount code */}
            <div>
              <label htmlFor="coupon" className="block text-sm font-medium text-ink">{t("checkout.coupon")} <span className="text-slate-500">{t("common.optional")}</span></label>
              <div className="mt-1 flex gap-2">
                <input
                  id="coupon"
                  value={couponText}
                  onChange={(e) => setCouponText(e.currentTarget.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyCoupon();
                    }
                  }}
                  autoComplete="off"
                  placeholder={t("checkout.coupon_placeholder")}
                  className="w-full rounded-xl border border-brand-200 bg-white px-4 py-2.5 font-mono text-sm uppercase tracking-wider focus:outline-none focus:ring-2 focus:ring-brand-100"
                />
                <button
                  type="button"
                  onClick={applyCoupon}
                  disabled={couponText.length < 4 || couponFetcher.state !== "idle"}
                  className="shrink-0 rounded-full border border-brand-700 px-5 text-sm font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50"
                >
                  {couponFetcher.state !== "idle" ? t("checkout.checking") : t("checkout.apply")}
                </button>
              </div>
              {applied && <input type="hidden" name="coupon" value={applied.code} />}
              {preview && preview.code === couponText && (
                <p role="status" className={`mt-1 text-xs ${preview.error ? "text-red-700" : "font-semibold text-brand-700"}`}>
                  {preview.error ?? t("checkout.coupon_applied", { code: preview.code, amount: formatMoney({ amountMinor: preview.totalDiscountMinor, currency: cart.currency }) })}
                </p>
              )}
              {applied?.lines.filter((l) => l.problem).map((l) => (
                <p key={l.storeId} className="mt-1 text-xs text-slate-500">{l.storeName}: {l.problem}</p>
              ))}
            </div>

            {/* Marzeneb rewards (from the referral program) */}
            {vouchers.length > 0 && (
              <fieldset>
                <legend className="text-sm font-medium text-ink">{t("checkout.reward_title")}</legend>
                <div className="mt-1 space-y-2">
                  <label className="flex items-center gap-3 rounded-xl border border-brand-100 px-4 py-2.5 text-sm">
                    <input type="radio" name="voucher" value="" checked={!chosen} onChange={() => setVoucherId("")} />
                    {t("checkout.no_reward")}
                  </label>
                  {vouchers.map((v) => {
                    const ok = afterCoupon >= v.min_order_minor;
                    return (
                      <label key={v.id} className={`flex items-center gap-3 rounded-xl border px-4 py-2.5 text-sm ${chosen?.id === v.id ? "border-brand-700 bg-brand-50" : "border-brand-100"} ${ok ? "" : "opacity-60"}`}>
                        <input type="radio" name="voucher" value={v.id} disabled={!ok} checked={chosen?.id === v.id} onChange={() => setVoucherId(v.id)} />
                        <span>
                          <strong>{t("checkout.reward_off", { amount: formatMoney({ amountMinor: v.amount_minor, currency: cart.currency }) })}</strong>
                          <span className="block text-xs text-slate-500">
                            {ok ? t("checkout.reward_paid") : t("checkout.reward_needs", { amount: formatMoney({ amountMinor: v.min_order_minor, currency: cart.currency }) })} ·{" "}
                            {t("checkout.valid_until", { date: formatDate(v.expires_at, locale, { day: "numeric", month: "short" }) })}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {direct ? (
              <div className="rounded-xl bg-brand-50 p-4 text-sm text-brand-900">
                <p className="font-semibold">{t("checkout.direct_title")}</p>
                <p className="mt-1">{t("checkout.direct_info")}</p>
                {cart.groups.length > 1 && <p className="mt-1">{t("checkout.direct_many", { count: cart.groups.length })}</p>}
              </div>
            ) : payment.testPayments ? (
              <div className="rounded-xl bg-gold-50 p-4 text-sm text-gold-900">
                {t("checkout.prototype")}
              </div>
            ) : null}
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
            >
              {busy ? t("checkout.placing") : t("checkout.place", { amount: formatMoney({ amountMinor: totalAfter, currency: cart.currency }) })}
            </button>
          </Form>

          <aside className="h-fit space-y-4">
            {cart.groups.map((g) => (
              <div key={g.store.id} className="rounded-2xl border border-brand-100 bg-white p-4">
                <p className="font-semibold text-ink">🏪 {g.store.name}</p>
                <ul className="mt-2 space-y-1 text-sm">
                  {g.lines.map((l) => (
                    <li key={l.id} className="flex justify-between gap-3">
                      <span className="truncate text-slate-600">{l.quantity} × {l.title}</span>
                      <span className="shrink-0">{formatMoney({ amountMinor: l.lineTotalMinor, currency: l.currency })}</span>
                    </li>
                  ))}
                </ul>
                {discountFor(g.store.id) && (
                  <p className="mt-2 flex justify-between border-t border-brand-50 pt-2 text-sm font-semibold text-brand-700">
                    <span>🏷️ {applied?.code}</span>
                    <span>−{formatMoney({ amountMinor: discountFor(g.store.id)!.discountMinor, currency: cart.currency })}</span>
                  </p>
                )}
              </div>
            ))}
            {feeMinor > 0 && (
              <p className="flex justify-between px-1 text-sm text-slate-600">
                <span>{t("checkout.service_fee")}</span>
                <span>{formatMoney({ amountMinor: feeMinor, currency: cart.currency })}</span>
              </p>
            )}
            {courierTotal > 0 && (
              <p className="flex justify-between px-1 text-sm text-slate-600">
                <span>{t("checkout.delivery_fee_aside")}</span>
                <span>{formatMoney({ amountMinor: courierTotal, currency: cart.currency })}</span>
              </p>
            )}
            <div className="flex justify-between rounded-2xl bg-brand-700 p-4 text-lg font-bold text-white">
              <span>{t("common.total")}</span>
              <span>{formatMoney({ amountMinor: totalAfter, currency: cart.currency })}</span>
            </div>
            {rewardMinor > 0 && (
              <p className="flex justify-between px-1 text-sm font-semibold text-brand-700">
                <span>{t("checkout.reward")}</span>
                <span>−{formatMoney({ amountMinor: rewardMinor, currency: cart.currency })}</span>
              </p>
            )}
            {(applied || rewardMinor > 0) && (
              <p className="text-end text-sm text-slate-600">
                <span className="line-through">{formatMoney({ amountMinor: cart.totalMinor, currency: cart.currency })}</span> ·{" "}
                {t("checkout.you_save", { amount: formatMoney({ amountMinor: cart.totalMinor - goodsTotal, currency: cart.currency }) })}
              </p>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}

/** Hidden field with where this visit came from (filled in the browser). */
function AffiliateInput() {
  const [visit, setVisit] = useState<{ h: string; v: string | null; at: number } | null>(null);
  useEffect(() => setVisit(readAffiliate()), []);
  if (!visit) return null;
  return (
    <>
      <input type="hidden" name="aff" value={visit.h} />
      <input type="hidden" name="aff_at" value={visit.at} />
      <input type="hidden" name="aff_video" value={visit.v ?? ""} />
    </>
  );
}

function VisitSourceInput() {
  const [src, setSrc] = useState("");
  useEffect(() => setSrc(readVisitSource()), []);
  return <input type="hidden" name="src" value={src} />;
}
