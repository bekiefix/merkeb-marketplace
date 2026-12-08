import { useRef } from "react";
import type { ListingCard } from "../modules/catalog/listings.server";
import { useT } from "../i18n/useT";
import { ProductCard } from "./ProductCard";
import { ServiceCard } from "./ServiceCard";

// One row of cards you can swipe sideways (arrows on computers).
export function ProductRow({ title, cards, href }: { title: string; cards: ListingCard[]; href?: string }) {
  const t = useT();
  const ref = useRef<HTMLUListElement>(null);
  if (cards.length === 0) return null;

  const scroll = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const rtl = getComputedStyle(el).direction === "rtl";
    el.scrollBy({ left: dir * el.clientWidth * 0.85 * (rtl ? -1 : 1) });
  };
  const arrow = "absolute top-1/2 z-10 hidden h-20 w-9 -translate-y-1/2 items-center justify-center rounded-md bg-white/95 text-2xl text-ink shadow-md ring-1 ring-slate-200 hover:bg-white focus:opacity-100 md:flex md:opacity-0 md:transition md:group-hover/row:opacity-100";

  return (
    <section className="rounded-xl bg-white p-4 shadow-sm sm:p-5">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-lg font-bold text-ink sm:text-xl">{title}</h2>
        {href && <a href={href} className="shrink-0 text-sm font-semibold text-brand-700 hover:underline">{t("home.see_all")}</a>}
      </div>
      <div className="group/row relative mt-3">
        <button type="button" onClick={() => scroll(-1)} aria-label={t("slide.prev")} className={`${arrow} -start-2`}>
          <span className="rtl:rotate-180">‹</span>
        </button>
        <ul ref={ref} className="mz-scroll -mx-1 flex snap-x snap-mandatory gap-3 overflow-x-auto px-1 pb-1 sm:gap-4">
          {cards.map((c) =>
            c.kind === "product" ? (
              <li key={c.product.href ?? c.product.slug} className="w-40 shrink-0 snap-start sm:w-48 lg:w-52 [&>article]:h-full">
                <ProductCard product={c.product} />
              </li>
            ) : (
              <li key={c.service.href ?? c.service.slug} className="w-64 shrink-0 snap-start sm:w-72 [&>article]:h-full">
                <ServiceCard service={c.service} />
              </li>
            ),
          )}
        </ul>
        <button type="button" onClick={() => scroll(1)} aria-label={t("slide.next")} className={`${arrow} -end-2`}>
          <span className="rtl:rotate-180">›</span>
        </button>
      </div>
    </section>
  );
}
