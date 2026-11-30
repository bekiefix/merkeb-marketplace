import { useT } from "../i18n/useT";

// Star rating, e.g. ★ 4.6 (128). Shows "New" when there are no reviews yet.
type RatingProps = {
  rating: number;
  reviewCount: number;
};

export function Rating({ rating, reviewCount }: RatingProps) {
  const t = useT();
  if (reviewCount === 0) {
    return (
      <span className="inline-flex rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
        {t("card.new")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-600">
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5 fill-gold-400" aria-hidden="true">
        <path d="M10 1.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L10 14.9l-5.2 2.7 1-5.8L1.5 7.7l5.9-.9z" />
      </svg>
      <span className="font-semibold text-ink">{rating.toFixed(1)}</span>
      <span>({reviewCount.toLocaleString("en")})</span>
      <span className="sr-only">
        {t("card.rated", { rating: rating.toFixed(1), count: reviewCount })}
      </span>
    </span>
  );
}
