import { data } from "react-router";
import { useTestMode } from "../i18n/useTestMode";
import type { Route } from "./+types/home";
import { DEFAULT_DESCRIPTION, seoMeta, siteUrlFrom, websiteLd } from "../modules/seo/seo";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { CategoryNav } from "../components/CategoryNav";
import { StoreCard } from "../components/StoreCard";
import { Slideshow, type Slide } from "../components/Slideshow";
import { ProductRow } from "../components/ProductRow";
import { BadgeCheckIcon, BoxIcon, ChatIcon, DownloadIcon, ShieldIcon, ToolIcon } from "../components/icons";
import { getHeaderUser } from "../modules/auth/session.server";
import { getNewestStores, getTopCategories } from "../modules/catalog/listings.server";
import { getHomeSections, getPictureSlides, getRow } from "../modules/design/design.server";
import { getVideos } from "../modules/videos/videos.server";
import { VideoRow } from "../components/Videos";
import { pick } from "../modules/design/design";
import { useLocale, useT } from "../i18n/useT";
import { InstallBanner } from "../components/InstallApp";

export function meta({ matches }: Route.MetaArgs) {
  const siteUrl = siteUrlFrom(matches);
  return seoMeta({
    siteUrl,
    path: "/",
    title: "Marzeneb — Ethiopia's marketplace for products, digital goods and services",
    description: DEFAULT_DESCRIPTION,
    image: siteUrl ? `${siteUrl}/icons/icon-512.png` : null,
    jsonLd: siteUrl ? websiteLd(siteUrl) : [],
  });
}

// Where "See all" goes for each kind of row
const SEE_ALL: Record<string, string> = {
  new: "/search?q=&sort=newest", popular: "/search?q=", services: "/d/service", digital: "/d/digital", physical: "/d/physical", deals: "/search?q=",
};

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers, headerUser } = await getHeaderUser(request);
  const [categories, sections, pictures] = await Promise.all([
    getTopCategories(supabase),
    getHomeSections(supabase).catch(() => []),
    getPictureSlides(supabase).catch(() => []),
  ]);
  // Each row of the home page, in the Designer's order
  const rows = await Promise.all(
    sections.map(async (s, i) => {
      if (s.type !== "row") return { key: `s${i}`, type: "slideshow" as const };
      if (s.source === "videos") return { key: `s${i}`, type: "videos" as const, title: s.title, videos: await getVideos(supabase, { limit: 12 }) };
      if (s.source === "stores") return { key: `s${i}`, type: "stores" as const, title: s.title, stores: await getNewestStores(supabase, 8) };
      const cards = await getRow(supabase, s.source).catch(() => []);
      const href = SEE_ALL[s.source] ?? (s.source.startsWith("category:") ? `/c/${s.source.slice(9)}` : undefined);
      return { key: `s${i}`, type: "row" as const, source: s.source, title: s.title, cards, href };
    }),
  );
  return data({ headerUser, categories, rows, pictures }, { headers });
}

const departments = [
  { key: "physical", href: "/d/physical", icon: <BoxIcon className="h-7 w-7" /> },
  { key: "digital", href: "/d/digital", icon: <DownloadIcon className="h-7 w-7" /> },
  { key: "service", href: "/d/service", icon: <ToolIcon className="h-7 w-7" /> },
] as const;

const trustPoints = [
  { icon: <BadgeCheckIcon className="h-6 w-6" />, title: "trust.verified_title", text: "trust.verified_text" },
  { icon: <ShieldIcon className="h-6 w-6" />, title: "trust.protection_title", text: "trust.protection_text" },
  { icon: <ChatIcon className="h-6 w-6" />, title: "trust.languages_title", text: "trust.languages_text" },
] as const;

export default function Home({ loaderData }: Route.ComponentProps) {
  const { headerUser, categories, rows, pictures } = loaderData;
  const t = useT();
  const locale = useLocale();
  const testMode = useTestMode();

  // Slideshow: the Designer's pictures and paid banners, then "new" and "popular" showcases
  const slides: Slide[] = [
    ...pictures.map((p) => ({ kind: "picture" as const, id: p.id, imageUrl: p.imageUrl, href: p.href, alt: pick(p.alt, locale), sponsored: p.sponsored })),
    ...(pictures.length === 0 ? [{ kind: "welcome" as const, id: "welcome" }] : []),
    ...rows.flatMap((r) =>
      r.type === "row" && ["new", "popular", "services"].includes(r.source) && r.cards.length >= 2
        ? [{ kind: "showcase" as const, id: `show-${r.key}`, title: pick(r.title, locale), href: r.href ?? "/search?q=", cards: r.cards }]
        : [],
    ),
  ];
  const slideshowFirst = rows[0]?.type === "slideshow";

  return (
    <div className="flex min-h-screen flex-col bg-slate-100">
      {testMode && <p className="bg-gold-100 px-4 py-2 text-center text-xs font-medium text-gold-900">{t("home.banner")}</p>}
      <SiteHeader user={headerUser} />
      <CategoryNav categories={categories} />

      <main className="flex-1">
        {rows.map((r, i) => {
          if (r.type === "slideshow") {
            return (
              <div key={r.key} className="mx-auto max-w-7xl">
                <Slideshow slides={slides} />
              </div>
            );
          }
          const after = (
            <>
              {/* Department tiles sit just under the slideshow */}
              {i === 1 && slideshowFirst && <DepartmentTiles />}
            </>
          );
          if (r.type === "videos") {
            return r.videos.length ? (
              <div key={r.key} className="mx-auto max-w-7xl px-3 pt-4 sm:px-4">
                {after}
                <VideoRow title={pick(r.title, locale) || t("video.watch_title")} videos={r.videos} hrefFor={(v) => `/watch/${v.id}`} seeAll="/watch" />
              </div>
            ) : null;
          }
          if (r.type === "stores") {
            return r.stores.length ? (
              <div key={r.key} className="mx-auto max-w-7xl px-3 pt-4 sm:px-4">
                {after}
                <section className="rounded-xl bg-white p-4 shadow-sm sm:p-5">
                  <h2 className="text-lg font-bold text-ink sm:text-xl">{pick(r.title, locale) || t("home.top_stores")}</h2>
                  <ul className="mz-scroll mt-3 flex snap-x gap-4 overflow-x-auto pb-1">
                    {r.stores.map((s) => <li key={s.slug} className="w-72 shrink-0 snap-start [&>*]:h-full"><StoreCard store={s} /></li>)}
                  </ul>
                </section>
              </div>
            ) : null;
          }
          return (
            <div key={r.key} className="mx-auto max-w-7xl px-3 pt-4 sm:px-4">
              {after}
              <ProductRow title={pick(r.title, locale)} cards={r.cards} href={r.href} />
            </div>
          );
        })}
        {!slideshowFirst && <div className="mx-auto max-w-7xl px-3 pt-4 sm:px-4"><DepartmentTiles /></div>}

        <InstallBanner />

        <section className="mx-auto max-w-7xl px-3 pt-6 sm:px-4">
          <div className="grid gap-6 rounded-xl bg-white p-6 shadow-sm sm:grid-cols-3">
            {trustPoints.map((point) => (
              <div key={point.title} className="flex gap-4">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gold-100 text-gold-800">{point.icon}</span>
                <div>
                  <p className="font-semibold text-ink">{t(point.title)}</p>
                  <p className="mt-1 text-sm text-slate-600">{t(point.text)}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}

function DepartmentTiles() {
  const t = useT();
  return (
    <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-4">
      {departments.map((d) => (
        <a key={d.key} href={d.href} className="group flex flex-col items-center gap-2 rounded-xl bg-white p-3 text-center shadow-sm transition hover:shadow-md sm:flex-row sm:p-5 sm:text-start">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700 group-hover:bg-brand-700 group-hover:text-white">{d.icon}</span>
          <span className="min-w-0">
            <span className="block text-sm font-bold text-ink sm:text-base">{t(`dept.${d.key}`)}</span>
            <span className="hidden text-sm text-slate-600 sm:line-clamp-2">{t(`dept.${d.key}_desc`)}</span>
          </span>
        </a>
      ))}
    </div>
  );
}
