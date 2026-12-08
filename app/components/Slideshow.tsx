import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { ListingCard } from "../modules/catalog/listings.server";
import { formatMoney, type Money } from "../lib/money";
import { useCategoryName, useLocale, useT } from "../i18n/useT";
import { LogoMark } from "./Logo";
import { Rating } from "./Rating";
import { BoxIcon } from "./icons";

export type Slide =
  | { kind: "picture"; id: string; imageUrl: string; href: string | null; alt: string; sponsored: string | null }
  | { kind: "welcome"; id: string }
  | { kind: "showcase"; id: string; title: string; href: string; cards: ListingCard[] }
  | { kind: "listing"; id: string; card: ListingCard };

type Tile = { href: string; title: string; imageUrl?: string; price: Money; rating: number; reviewCount: number; category: string };
function tile(c: ListingCard): Tile {
  if (c.kind === "product") {
    const p = c.product;
    return { href: p.href ?? "#", title: p.title, imageUrl: p.imageUrl, price: p.price, rating: p.rating, reviewCount: p.reviewCount, category: p.category };
  }
  const s = c.service;
  return { href: s.href ?? "#", title: s.title, imageUrl: s.seller.logoUrl ?? undefined, price: s.startingPrice, rating: s.rating, reviewCount: s.reviewCount, category: s.category };
}

const INTERVAL = 6000;

// A big swipeable slideshow. Moves by itself every 6 seconds, stops while you
// point at it, focus it or press pause, and never moves for people who turned
// off animations on their device.
export function Slideshow({ slides, label }: { slides: Slide[]; label?: string }) {
  const t = useT();
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false); // pressed the pause button
  const [hovering, setHovering] = useState(false);
  const [reduced, setReduced] = useState(true);
  const count = slides.length;

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
  }, []);

  const goTo = useCallback((i: number) => {
    const el = trackRef.current;
    if (!el || count === 0) return;
    const n = (i + count) % count;
    const rtl = getComputedStyle(el).direction === "rtl";
    el.scrollTo({ left: n * el.clientWidth * (rtl ? -1 : 1) });
  }, [count]);

  // Which slide is showing (works for swipes too)
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const onScroll = () => setIndex(Math.round(Math.abs(el.scrollLeft) / Math.max(el.clientWidth, 1)));
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (paused || hovering || reduced || count < 2) return;
    const id = window.setInterval(() => {
      if (!document.hidden) goTo(index + 1);
    }, INTERVAL);
    return () => window.clearInterval(id);
  }, [paused, hovering, reduced, count, index, goTo]);

  if (count === 0) return null;
  const arrow = "absolute top-1/2 z-10 hidden h-12 w-10 -translate-y-1/2 items-center justify-center rounded-md bg-white/80 text-2xl text-ink shadow hover:bg-white sm:flex";

  return (
    <section
      aria-roledescription="carousel"
      aria-label={label ?? t("slide.region")}
      className="relative"
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onFocus={() => setHovering(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setHovering(false)}
    >
      <div ref={trackRef} className="mz-scroll flex snap-x snap-mandatory overflow-x-auto">
        {slides.map((s, i) => (
          <div key={s.id} role="group" aria-roledescription="slide" aria-label={`${i + 1} / ${count}`} aria-hidden={i !== index}
            className="relative aspect-[2/1] w-full shrink-0 snap-start overflow-hidden sm:aspect-[3/1]">
            <SlideBody slide={s} active={i === index} />
          </div>
        ))}
      </div>

      {count > 1 && (
        <>
          <button type="button" onClick={() => goTo(index - 1)} aria-label={t("slide.prev")} className={`${arrow} start-2`}>
            <span className="rtl:rotate-180">‹</span>
          </button>
          <button type="button" onClick={() => goTo(index + 1)} aria-label={t("slide.next")} className={`${arrow} end-2`}>
            <span className="rtl:rotate-180">›</span>
          </button>
          <div className="absolute bottom-2 start-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/30 px-2 py-1 rtl:translate-x-1/2">
            {!reduced && (
              <button type="button" onClick={() => setPaused((p) => !p)} aria-label={paused ? t("slide.play") : t("slide.pause")}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-black/45 text-xs text-white hover:bg-black/65">
                {paused ? "▶" : "❚❚"}
              </button>
            )}
            {slides.map((s, i) => (
              <button key={s.id} type="button" onClick={() => goTo(i)} aria-label={t("slide.goto", { n: i + 1 })} aria-current={i === index}
                className={`h-2.5 rounded-full transition-all ${i === index ? "w-6 bg-white" : "w-2.5 bg-white/55 hover:bg-white/80"} ring-1 ring-black/20`} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function SlideBody({ slide, active }: { slide: Slide; active: boolean }) {
  const t = useT();
  const tab = active ? 0 : -1; // hidden slides can't be reached with Tab
  switch (slide.kind) {
    case "picture": {
      const img = (
        <>
          {/* Blurred copy fills the space when the picture is cut differently on phones */}
          <img src={slide.imageUrl} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-110 object-cover blur-xl sm:hidden" />
          <img src={slide.imageUrl} alt={slide.alt} loading="lazy" decoding="async" className="relative h-full w-full object-contain sm:object-cover" />
          {slide.sponsored && (
            <span className="absolute end-3 top-3 rounded bg-white/90 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
              {t("slide.sponsored_by", { name: slide.sponsored })}
            </span>
          )}
        </>
      );
      return slide.href ? <a href={slide.href} tabIndex={tab} className="block h-full">{img}</a> : img;
    }
    case "welcome":
      return (
        <Panel>
          <div className="flex min-w-0 flex-1 flex-col justify-center">
            <h2 className="text-lg font-bold leading-tight sm:text-3xl lg:text-4xl">{t("home.welcome_title")}</h2>
            <p className="mt-2 line-clamp-2 max-w-xl text-xs text-brand-100 sm:text-base">{t("home.welcome_text")}</p>
            <div className="mt-3 flex gap-2 sm:mt-5">
              <a href="/search?q=" tabIndex={tab} className="rounded-full bg-gold-400 px-4 py-1.5 text-xs font-semibold text-ink hover:bg-gold-300 sm:px-6 sm:py-2.5 sm:text-sm">{t("home.shop_now")}</a>
              <a href="/seller" tabIndex={tab} className="rounded-full border border-white/50 px-4 py-1.5 text-xs font-semibold hover:bg-white/10 sm:px-6 sm:py-2.5 sm:text-sm">{t("header.sell")}</a>
            </div>
          </div>
          <LogoMark variant="white" size={150} className="hidden shrink-0 opacity-90 md:block" />
        </Panel>
      );
    case "showcase":
      return (
        <Panel>
          <div className="flex shrink-0 flex-col justify-center sm:w-56">
            <h2 className="text-base font-bold leading-tight sm:text-2xl lg:text-3xl">{slide.title}</h2>
            <a href={slide.href} tabIndex={tab} className="mt-2 inline-block w-fit rounded-full bg-gold-400 px-4 py-1.5 text-xs font-semibold text-ink hover:bg-gold-300 sm:mt-4 sm:px-5 sm:py-2 sm:text-sm">
              {t("home.see_all")}
            </a>
          </div>
          <ul className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-4">
            {slide.cards.slice(0, 4).map((c, i) => <MiniTile key={i} tile={tile(c)} tab={tab} hideOnPhone={i >= 2} />)}
          </ul>
        </Panel>
      );
    case "listing":
      return <ListingSlide tile={tile(slide.card)} tab={tab} />;
  }
}

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full items-stretch gap-4 bg-gradient-to-br from-brand-700 via-brand-800 to-brand-950 px-5 py-4 pb-10 text-white sm:gap-8 sm:px-14 sm:py-8 sm:pb-12">
      {children}
    </div>
  );
}

function MiniTile({ tile: x, tab, hideOnPhone }: { tile: Tile; tab: number; hideOnPhone: boolean }) {
  const locale = useLocale();
  return (
    <li className={`${hideOnPhone ? "hidden sm:block" : ""} min-w-0`}>
      <a href={x.href} tabIndex={tab} className="group flex h-full flex-col overflow-hidden rounded-lg bg-white text-ink shadow">
        <span className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-brand-50 text-brand-300 max-sm:aspect-[5/3]">
          {x.imageUrl ? <img src={x.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" /> : <BoxIcon className="h-8 w-8" />}
        </span>
        <span className="truncate px-2 pt-1 text-[11px] sm:text-xs">{x.title}</span>
        <span className="px-2 pb-1.5 text-xs font-bold sm:text-sm">{formatMoney(x.price, locale)}</span>
      </a>
    </li>
  );
}

function ListingSlide({ tile: x, tab }: { tile: Tile; tab: number }) {
  const t = useT();
  const locale = useLocale();
  const catName = useCategoryName();
  return (
    <a href={x.href} tabIndex={tab} className="group flex h-full items-center gap-4 bg-gradient-to-br from-white to-brand-50 px-5 pb-8 pt-4 sm:gap-10 sm:px-16">
      <span className="flex h-full w-2/5 max-w-md shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white text-brand-300 shadow-sm">
        {x.imageUrl ? <img src={x.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" /> : <BoxIcon className="h-14 w-14" />}
      </span>
      <span className="min-w-0">
        <span className="block text-xs font-semibold text-gold-700">{catName(x.category)}</span>
        <span className="mt-1 line-clamp-2 block text-base font-bold leading-tight text-ink sm:text-3xl">{x.title}</span>
        <span className="mt-1 hidden sm:block"><Rating rating={x.rating} reviewCount={x.reviewCount} /></span>
        <span className="mt-1 block text-lg font-bold text-brand-800 sm:mt-3 sm:text-2xl">{formatMoney(x.price, locale)}</span>
        <span className="mt-2 inline-block rounded-full bg-gold-400 px-4 py-1.5 text-xs font-semibold text-ink group-hover:bg-gold-300 sm:mt-4 sm:px-6 sm:py-2 sm:text-sm">{t("home.shop_now")}</span>
      </span>
    </a>
  );
}
