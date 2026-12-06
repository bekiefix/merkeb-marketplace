// Courier delivery box on the buyer's and the seller's order pages.
import { Form } from "react-router";
import { MapView, type MapPoint } from "./DeliveryMap";
import { StarInput } from "./StarInput";
import { useLocale, useT, useTx } from "../i18n/useT";
import { formatMoney } from "../lib/money";
import { formatTime } from "../lib/format";
import { averageRating, VEHICLE_EMOJI, type Vehicle } from "../modules/delivery/delivery";
import { methodName } from "../modules/payments/settings";
import type { CourierCard, DeliveryRow, MyCourierRating } from "../modules/delivery/delivery.server";

export function CourierPanel({
  role,
  delivery: d,
  card,
  myRating,
}: {
  role: "buyer" | "seller";
  delivery: DeliveryRow;
  card: CourierCard | null;
  myRating: MyCourierRating | null;
}) {
  const t = useT();
  const tx = useTx();
  const locale = useLocale();
  const money = (m: number) => formatMoney({ amountMinor: m, currency: "ETB" });
  const live = ["accepted", "picked_up", "arrived"].includes(d.status);
  const points: MapPoint[] = [
    { lat: d.pickup_lat, lng: d.pickup_lng, kind: "pickup", label: t("map.pickup") },
    { lat: d.drop_lat, lng: d.drop_lng, kind: "drop", label: t("map.drop") },
    ...(live && d.last_lat !== null && d.last_lng !== null ? [{ lat: d.last_lat, lng: d.last_lng, kind: "courier" as const, label: card?.full_name ?? t("map.courier") }] : []),
  ];
  const avg = card ? averageRating(card.rating_sum, card.rating_count) : null;
  const button = "rounded-full bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600";

  return (
    <div className="space-y-3 border-t border-brand-100 bg-brand-50/40 px-5 py-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-ink">{t("delivery.title")}</p>
        <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-brand-800 ring-1 ring-brand-100">{tx(`delstatus.${d.status}`)}</span>
      </div>
      <p className="text-slate-700">
        {t("delivery.fee", { amount: money(d.fee_minor), km: String(d.distance_km) })}
        {role === "buyer" && d.status !== "cancelled" && !d.fee_received_at && <span className="block text-xs text-slate-500">{t("delivery.fee_buyer_note")}</span>}
      </p>

      {d.status !== "cancelled" && d.status !== "completed" && <MapView points={points} height={240} label={t("delivery.map_label")} />}
      {live && d.last_location_at && <p className="text-xs text-slate-500">{t("delivery.live", { time: formatTime(d.last_location_at, locale) })}</p>}

      {card && (
        <div className="flex flex-wrap items-start gap-4 rounded-2xl bg-white p-4 ring-1 ring-brand-100">
          {card.photo_url ? (
            <img src={card.photo_url} alt={card.full_name} className="h-20 w-20 rounded-2xl object-cover" />
          ) : (
            <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-slate-100 text-3xl" aria-hidden="true">🛵</div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t("delivery.courier")}</p>
            <p className="text-base font-bold text-ink">{card.full_name}</p>
            <p className="text-xs font-semibold text-brand-700">{t("delivery.verified")} · {t("delivery.id_last4", { digits: card.id_last4 })}</p>
            <p className="text-slate-600">
              {VEHICLE_EMOJI[card.vehicle as Vehicle] ?? "🛵"} {tx(`vehicle.${card.vehicle}`)} ·{" "}
              {avg ? t("delivery.rating", { avg, count: card.rating_count, done: card.deliveries_done }) : t("delivery.no_rating", { done: card.deliveries_done })}
            </p>
            <p className="text-slate-600">{t("delivery.tip_account", { method: methodName(card.payout_method, card.payout_provider_name), number: card.payout_account_number, name: card.payout_account_name })}</p>
          </div>
          <a href={`tel:${card.phone}`} className="rounded-full border border-brand-700 px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50" dir="ltr">{t("delivery.call")} {card.phone}</a>
        </div>
      )}

      {role === "seller" && d.status === "accepted" && (
        d.seller_handed_at ? (
          <p className="text-brand-800">{t("delivery.handed")}</p>
        ) : (
          <Form method="post" className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="deliveryId" value={d.id} />
            <button name="intent" value="hand-over" className={button}>{t("delivery.hand_over_btn")}</button>
            <span className="text-xs text-slate-600">{t("delivery.hand_over_hint")}</span>
          </Form>
        )
      )}

      {role === "buyer" && (d.status === "arrived" || d.status === "picked_up") && (
        <Form method="post" className="flex flex-wrap items-center gap-3 rounded-xl bg-gold-50 p-3" onSubmit={(e) => { if (!confirm(t("delivery.received_confirm"))) e.preventDefault(); }}>
          <input type="hidden" name="deliveryId" value={d.id} />
          <span className="flex-1 text-gold-900">{t("delivery.pay_courier", { amount: money(d.fee_minor) })}</span>
          <button name="intent" value="delivery-received" className={button}>{t("delivery.received_btn")}</button>
        </Form>
      )}

      {card && (d.status === "delivered" || d.status === "completed") && (
        <details className="rounded-xl border border-gold-200 bg-gold-50 px-3 py-2" open={!myRating}>
          <summary className="cursor-pointer font-semibold text-gold-900">
            {myRating ? t("delivery.your_rating", { stars: myRating.stars }) : t("delivery.rate_title")}
          </summary>
          <Form method="post" className="mt-3 space-y-3">
            <input type="hidden" name="deliveryId" value={d.id} />
            <StarInput defaultValue={myRating?.stars ?? 0} />
            <textarea name="comment" rows={2} maxLength={500} defaultValue={myRating?.comment ?? ""} placeholder={t("delivery.rate_comment")}
              className="w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm" />
            <div>
              <label htmlFor={`tip-${d.id}`} className="block text-xs font-medium text-ink">{t("delivery.tip")}</label>
              <input id={`tip-${d.id}`} name="tip" inputMode="decimal" defaultValue={myRating && myRating.tip_minor > 0 ? String(myRating.tip_minor / 100) : ""}
                className="mt-1 w-32 rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm" />
              <p className="mt-1 text-xs text-slate-600">{t("delivery.tip_hint")}</p>
            </div>
            <button name="intent" value="rate-courier" className={button}>{t("delivery.rate_save")}</button>
          </Form>
        </details>
      )}
    </div>
  );
}
