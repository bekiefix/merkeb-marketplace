import type { ListingCard } from "../modules/catalog/listings.server";
import { useT } from "../i18n/useT";
import { ProductCard } from "./ProductCard";
import { ServiceCard } from "./ServiceCard";

// Shows product cards (4 per row) and service cards (3 per row).
export function ListingGrid({ cards, emptyText }: { cards: ListingCard[]; emptyText?: string }) {
  const t = useT();
  const products = cards.flatMap((c) => (c.kind === "product" ? [c.product] : []));
  const services = cards.flatMap((c) => (c.kind === "service" ? [c.service] : []));

  if (cards.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
        <p className="font-semibold text-ink">{emptyText ?? t("grid.empty")}</p>
        <p className="mt-1 text-sm text-slate-600">
          Are you a seller?{" "}
          <a href="/seller" className="font-semibold text-brand-700">
            List it on Marzeneb for free
          </a>
          .
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {products.length > 0 && (
        <div className="grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-4">
          {products.map((p) => (
            <ProductCard key={p.href ?? p.slug} product={p} />
          ))}
        </div>
      )}
      {services.length > 0 && (
        <div className="grid gap-6 md:grid-cols-3">
          {services.map((s) => (
            <ServiceCard key={s.href ?? s.slug} service={s} />
          ))}
        </div>
      )}
    </div>
  );
}
