import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import type { CategoryLink } from "../modules/catalog/types";
import type { ListingCard } from "../modules/catalog/listings.server";
import { formatMoney } from "../lib/money";
import { useCategoryName, useLocale, useT } from "../i18n/useT";
import { BoxIcon } from "./icons";

type MenuData = { category: { slug: string; name: string }; children: { slug: string; name: string }[]; cards: ListingCard[] };

// Category bar under the header. Scrolls sideways on phones.
// On computers, pointing at a category (or pressing its ▾ button) opens a
// "mega menu" with its subcategories and what is popular in it right now.
export function CategoryNav({ categories, activeSlug }: { categories: CategoryLink[]; activeSlug?: string }) {
  const t = useT();
  const catName = useCategoryName();
  const [open, setOpen] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const wrapRef = useRef<HTMLDivElement>(null);
  const pill = "block whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm";

  const later = (slug: string | null, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(slug), ms);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    const onDown = (e: PointerEvent) => !wrapRef.current?.contains(e.target as Node) && setOpen(null);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative z-20 border-b border-slate-200 bg-white" onMouseLeave={() => later(null, 200)}>
      <nav aria-label={t("nav.categories")}>
        <ul className="mz-scroll mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-3 py-2 sm:px-4">
          <li>
            <a href="/" className={`${pill} ${!activeSlug ? "bg-brand-700 font-medium text-white" : "text-ink hover:bg-brand-50"}`}>
              {t("nav.all")}
            </a>
          </li>
          {categories.map((category) => {
            const active = category.slug === activeSlug;
            const isOpen = open === category.slug;
            return (
              <li key={category.slug} className="flex items-center"
                onPointerEnter={(e) => e.pointerType === "mouse" && later(category.slug, 180)}>
                <a href={`/c/${category.slug}`} aria-current={active ? "page" : undefined}
                  className={`${pill} ${active ? "bg-brand-700 font-medium text-white" : isOpen ? "bg-brand-50 text-brand-800" : "text-ink hover:bg-brand-50 hover:text-brand-700"}`}>
                  {catName(category.name)}
                </a>
                {/* Keyboard and screen readers: open the preview without leaving the page */}
                <button type="button" aria-expanded={isOpen} aria-controls="mega-menu"
                  aria-label={t("mega.more_about", { name: catName(category.name) })}
                  onClick={() => setOpen(isOpen ? null : category.slug)}
                  className="hidden h-7 w-5 items-center justify-center rounded text-xs text-slate-500 hover:bg-brand-50 md:flex">
                  ▾
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      {open && <MegaMenu slug={open} onMouseEnter={() => window.clearTimeout(timer.current)} />}
    </div>
  );
}

function MegaMenu({ slug, onMouseEnter }: { slug: string; onMouseEnter: () => void }) {
  const t = useT();
  const locale = useLocale();
  const catName = useCategoryName();
  const fetcher = useFetcher<MenuData>();
  useEffect(() => {
    fetcher.load(`/api/menu/${slug}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);
  const d = fetcher.data?.category.slug === slug ? fetcher.data : null;

  return (
    <div id="mega-menu" onMouseEnter={onMouseEnter}
      className="absolute inset-x-0 top-full hidden border-t border-slate-200 bg-white shadow-xl md:block">
      <div className="mx-auto grid max-w-7xl grid-cols-[14rem_1fr] gap-8 px-6 py-6">
        {!d ? (
          <p className="col-span-2 py-8 text-center text-sm text-slate-500" role="status">{t("mega.loading")}</p>
        ) : (
          <>
            <div>
              <p className="text-base font-bold text-ink">{catName(d.category.name)}</p>
              <ul className="mt-2 space-y-1 text-sm">
                {d.children.map((c) => (
                  <li key={c.slug}><a href={`/c/${c.slug}`} className="block rounded px-2 py-1 text-ink hover:bg-brand-50 hover:text-brand-700">{catName(c.name)}</a></li>
                ))}
              </ul>
              <a href={`/c/${d.category.slug}`} className="mt-3 inline-block text-sm font-semibold text-brand-700 hover:underline">
                {t("mega.see_all", { name: catName(d.category.name) })} <span className="inline-block rtl:rotate-180">→</span>
              </a>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-gold-700">{t("mega.popular")}</p>
              {d.cards.length === 0 ? (
                <p className="mt-6 text-sm text-slate-500">{t("home.row_empty")}</p>
              ) : (
                <ul className="mt-2 grid grid-cols-4 gap-4">
                  {d.cards.map((c) => {
                    const x = c.kind === "product"
                      ? { href: c.product.href, title: c.product.title, img: c.product.imageUrl, price: c.product.price }
                      : { href: c.service.href, title: c.service.title, img: c.service.seller.logoUrl ?? undefined, price: c.service.startingPrice };
                    return (
                      <li key={x.href}>
                        <a href={x.href} className="group block">
                          <span className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg bg-brand-50 text-brand-300">
                            {x.img ? <img src={x.img} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" /> : <BoxIcon className="h-8 w-8" />}
                          </span>
                          <span className="mt-1.5 line-clamp-2 block text-sm text-ink group-hover:text-brand-700">{x.title}</span>
                          <span className="block text-sm font-bold text-ink">{formatMoney(x.price, locale)}</span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
