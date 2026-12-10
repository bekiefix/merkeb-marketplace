import type { ServiceSummary } from "../modules/catalog/types";
import { formatMoney } from "../lib/money";
import { ApproxPrice } from "./Market";
import { Rating } from "./Rating";
import { VerifiedBadge } from "./VerifiedBadge";
import { useCategoryName, useT } from "../i18n/useT";

// Card for a fixed-price service listing.
export function ServiceCard({ service }: { service: ServiceSummary }) {
  const t = useT();
  const catName = useCategoryName();
  const days = service.deliveryDays === 1 ? t("card.day_one") : t("card.days", { count: service.deliveryDays });

  return (
    <article className="group relative flex flex-col rounded-2xl border border-brand-100 bg-white p-5 transition hover:-translate-y-1 hover:shadow-lg">
      {/* Seller */}
      <div className="flex items-center gap-3">
        {service.seller.logoUrl ? (
          <img src={service.seller.logoUrl} alt="" loading="lazy" className="h-10 w-10 rounded-full object-cover ring-1 ring-brand-100" />
        ) : (
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-700 text-sm font-bold text-gold-300">
            {service.seller.initials}
          </span>
        )}
        <div className="text-xs">
          <p className="flex items-center gap-1 font-semibold text-ink">
            {service.seller.name}
            {service.seller.verified && <VerifiedBadge />}
          </p>
          <p className="text-slate-500">{service.seller.city}</p>
        </div>
      </div>

      <p className="mt-4 flex items-center gap-2 text-xs font-medium text-gold-700">
        {service.sponsored && (
          <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">{t("card.sponsored")}</span>
        )}
        {catName(service.category)}
      </p>
      <h3 className="mt-1 line-clamp-2 font-semibold text-ink">
        <a href={service.href ?? "#"} className="after:absolute after:inset-0 group-hover:text-brand-700">
          {service.title}
        </a>
      </h3>

      <div className="mt-2">
        <Rating rating={service.rating} reviewCount={service.reviewCount} />
      </div>

      <div className="mt-auto flex items-end justify-between border-t border-brand-50 pt-4">
        <div>
          <p className="text-[11px] uppercase tracking-wide text-slate-500">{t("card.starting_at")}</p>
          <p className="text-lg font-bold text-brand-700">{formatMoney(service.startingPrice)}</p>
          <ApproxPrice amountMinor={service.startingPrice.amountMinor} className="block text-xs" />
        </div>
        <p className="rounded-full bg-cream px-3 py-1 text-xs font-medium text-brand-800">
          {t("card.delivery", { days })}
        </p>
      </div>
    </article>
  );
}
