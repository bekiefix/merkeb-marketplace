import type { PublicReview } from "../modules/catalog/listings.server";
import { useLocale, useT } from "../i18n/useT";
import { formatDate } from "../lib/format";

/** Stars filled to the exact rating, e.g. 4.5 → four and a half gold stars. */
export function Stars({ rating, size = "text-base" }: { rating: number; size?: string }) {
  const t = useT();
  const percent = Math.max(0, Math.min(100, (rating / 5) * 100));
  return (
    <span className={`relative inline-block ${size} leading-none tracking-tight`} role="img" aria-label={t("reviews.stars", { rating })}>
      <span className="text-slate-300" aria-hidden="true">★★★★★</span>
      <span className="absolute inset-y-0 start-0 overflow-hidden whitespace-nowrap text-gold-400" style={{ width: `${percent}%` }} aria-hidden="true">
        ★★★★★
      </span>
    </span>
  );
}

export function ReviewList({ reviews, storeName }: { reviews: PublicReview[]; storeName?: string }) {
  const t = useT();
  const locale = useLocale();
  if (reviews.length === 0) {
    return <p className="rounded-2xl bg-white p-6 text-sm text-slate-600">{t("reviews.none")}</p>;
  }
  return (
    <ul className="space-y-4">
      {reviews.map((r) => (
        <li key={r.id} className="rounded-2xl border border-brand-100 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Stars rating={r.rating} />
            <span className="text-xs text-slate-500">
              {formatDate(r.created_at, locale)}
            </span>
          </div>
          <p className="mt-1 text-sm font-semibold text-ink">
            {r.reviewer_name} <span className="ms-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">{t("reviews.verified_purchase")}</span>
          </p>
          {r.comment && <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{r.comment}</p>}
          {r.seller_reply && (
            <div className="mt-3 rounded-xl bg-cream p-3 text-sm">
              <p className="font-semibold text-ink">{t("reviews.reply_from", { store: storeName ?? t("reviews.the_seller") })}</p>
              <p className="mt-1 whitespace-pre-line text-slate-700">{r.seller_reply}</p>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
