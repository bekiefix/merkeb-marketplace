import type { ProductSummary } from "../modules/catalog/types";
import { discountPercent, formatMoney } from "../lib/money";
import { ApproxPrice } from "./Market";
import { Rating } from "./Rating";
import { VerifiedBadge } from "./VerifiedBadge";
import { BoxIcon, DownloadIcon } from "./icons";
import { useCategoryName, useT } from "../i18n/useT";

// Card for a physical or digital product.
// Shows the cover photo thumbnail, or a light placeholder when there is none.
export function ProductCard({ product }: { product: ProductSummary }) {
  const t = useT();
  const catName = useCategoryName();
  const discount = product.originalPrice
    ? discountPercent(product.originalPrice, product.price)
    : 0;
  const Icon = product.department === "digital" ? DownloadIcon : BoxIcon;

  return (
    <article className="group relative flex flex-col overflow-hidden rounded-2xl border border-brand-100 bg-white transition hover:-translate-y-1 hover:shadow-lg">
      {/* Image placeholder */}
      <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden bg-brand-50 text-brand-300">
        {product.imageUrl ? (
          <img
            src={product.imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition group-hover:scale-105"
          />
        ) : (
          <Icon className="h-12 w-12" />
        )}
        <div className="absolute start-3 top-3 flex gap-2">
          {product.sponsored && (
            <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
              {t("card.sponsored")}
            </span>
          )}
          {discount > 0 && (
            <span className="rounded-full bg-gold-400 px-2 py-0.5 text-[11px] font-bold text-ink">
              −{discount}%
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col p-4">
        <p className="text-xs font-medium text-gold-700">{catName(product.category)}</p>
        <h3 className="mt-1 line-clamp-2 text-sm font-semibold text-ink">
          {/* The link covers the whole card (see "after:" classes) */}
          <a href={product.href ?? "#"} className="after:absolute after:inset-0 group-hover:text-brand-700">
            {product.title}
          </a>
        </h3>

        <div className="mt-2">
          <Rating rating={product.rating} reviewCount={product.reviewCount} />
        </div>

        <div className="mt-3 flex flex-wrap items-baseline gap-x-2">
          <span className="text-lg font-bold text-brand-700">{formatMoney(product.price)}</span>
          {product.originalPrice && (
            <span className="text-xs text-slate-400 line-through">
              {formatMoney(product.originalPrice)}
            </span>
          )}
          <ApproxPrice amountMinor={product.price.amountMinor} className="w-full text-xs" />
        </div>

        <div className="mt-auto pt-3 text-xs text-slate-600">
          <p className="flex items-center gap-1">
            {product.store.logoUrl && <img src={product.store.logoUrl} alt="" loading="lazy" className="h-5 w-5 rounded-md object-cover ring-1 ring-brand-100" />}
            {product.store.name}
            {product.store.verified && <VerifiedBadge />}
          </p>
          <p className="mt-1">{product.deliveryNote === "Instant download" ? t("card.instant_download") : product.deliveryNote}</p>
        </div>
      </div>
    </article>
  );
}
