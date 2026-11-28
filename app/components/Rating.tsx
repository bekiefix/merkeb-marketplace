// Star rating, e.g. ★ 4.6 (128)
type RatingProps = {
  rating: number;
  reviewCount: number;
};

export function Rating({ rating, reviewCount }: RatingProps) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-600">
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5 fill-gold-400" aria-hidden="true">
        <path d="M10 1.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L10 14.9l-5.2 2.7 1-5.8L1.5 7.7l5.9-.9z" />
      </svg>
      <span className="font-semibold text-ink">{rating.toFixed(1)}</span>
      <span>({reviewCount.toLocaleString("en")})</span>
      <span className="sr-only">
        Rated {rating.toFixed(1)} out of 5 from {reviewCount} reviews
      </span>
    </span>
  );
}
