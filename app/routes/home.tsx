import { data } from "react-router";
import { useTestMode } from "../i18n/useTestMode";
import type { Route } from "./+types/home";
import { DEFAULT_DESCRIPTION, seoMeta, siteUrlFrom, websiteLd } from "../modules/seo/seo";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { DepartmentCard } from "../components/DepartmentCard";
import { LogoMark } from "../components/Logo";
import { CategoryNav } from "../components/CategoryNav";
import { ListingGrid } from "../components/ListingGrid";
import { StoreCard } from "../components/StoreCard";
import { SectionHeader } from "../components/SectionHeader";
import { BadgeCheckIcon, BoxIcon, ChatIcon, DownloadIcon, ShieldIcon, ToolIcon } from "../components/icons";
import { getHeaderUser } from "../modules/auth/session.server";
import { findListings, getNewestStores, getTopCategories } from "../modules/catalog/listings.server";
import { useCategoryName, useT } from "../i18n/useT";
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

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers, headerUser } = await getHeaderUser(request);
  const [categories, products, services, stores] = await Promise.all([
    getTopCategories(supabase),
    findListings(supabase, { departments: ["physical", "digital"], limit: 8 }),
    findListings(supabase, { departments: ["service"], limit: 6 }),
    getNewestStores(supabase, 6),
  ]);
  return data({ headerUser, categories, products, services, stores }, { headers });
}

// Text comes from the translation files (app/i18n/messages)
const departments = [
  { key: "physical", href: "/d/physical", icon: <BoxIcon className="h-6 w-6" />, examples: ["electronics", "fashion", "home-kitchen", "beauty"] },
  { key: "digital", href: "/d/digital", icon: <DownloadIcon className="h-6 w-6" />, examples: ["ebooks", "courses", "templates", "music-audio"] },
  { key: "service", href: "/d/service", icon: <ToolIcon className="h-6 w-6" />, examples: ["design", "writing", "tutoring", "repairs"] },
] as const;

const trustPoints = [
  { icon: <BadgeCheckIcon className="h-6 w-6" />, title: "trust.verified_title", text: "trust.verified_text" },
  { icon: <ShieldIcon className="h-6 w-6" />, title: "trust.protection_title", text: "trust.protection_text" },
  { icon: <ChatIcon className="h-6 w-6" />, title: "trust.languages_title", text: "trust.languages_text" },
] as const;

export default function Home({ loaderData }: Route.ComponentProps) {
  const { headerUser, categories, products, services, stores } = loaderData;
  const t = useT();
  const catName = useCategoryName();
  const testMode = useTestMode();

  return (
    <div className="flex min-h-screen flex-col">
      {testMode && (
        <p className="bg-gold-100 px-4 py-2 text-center text-xs font-medium text-gold-900">
          {t("home.banner")}
        </p>
      )}

      <SiteHeader user={headerUser} />
      <CategoryNav categories={categories} />

      <main className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden bg-brand-700 text-white">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 sm:py-24 md:grid-cols-[1.4fr_1fr]">
            <div>
              <p className="inline-block rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-gold-300">
                {t("home.pill")}
              </p>
              <h1 className="mt-5 text-4xl font-bold leading-tight sm:text-5xl">
                {t("home.title_1")} <span className="text-gold-400">{t("home.title_2")}</span>
              </h1>
              <p className="mt-5 max-w-xl text-lg text-brand-100">
                {t("home.subtitle")}
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <a href="#departments" className="rounded-full bg-gold-400 px-6 py-3 font-semibold text-ink hover:bg-gold-300">
                  {t("home.start_shopping")}
                </a>
                <a href="/seller" className="rounded-full border border-brand-300 px-6 py-3 font-semibold text-white hover:bg-brand-600">
                  {t("home.open_store")}
                </a>
              </div>
            </div>
            <div className="hidden justify-center md:flex">
              <div className="flex h-64 w-64 items-center justify-center rounded-full bg-brand-600 ring-8 ring-brand-800">
                <LogoMark size={160} variant="white" />
              </div>
            </div>
          </div>
        </section>

        {/* Departments */}
        <InstallBanner />

        <section id="departments" className="mx-auto max-w-6xl px-4 py-16">
          <SectionHeader eyebrow={t("home.departments_eyebrow")} title={t("home.departments_title")} />
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {departments.map((d) => (
              <DepartmentCard
                key={d.key}
                href={d.href}
                icon={d.icon}
                title={t(`dept.${d.key}`)}
                description={t(`dept.${d.key}_desc`)}
                examples={d.examples.map((slug) => catName(slug))}
              />
            ))}
          </div>
        </section>

        {/* Newest products */}
        <section className="mx-auto max-w-6xl px-4 pb-16">
          <SectionHeader eyebrow={t("home.just_listed")} title={t("home.new_products")} linkLabel={t("common.view_all")} linkHref="/d/physical" />
          <div className="mt-8">
            <ListingGrid cards={products} emptyText={t("home.no_products")} />
          </div>
        </section>

        {/* Services */}
        <section className="bg-white py-16">
          <div className="mx-auto max-w-6xl px-4">
            <SectionHeader eyebrow={t("home.services_eyebrow")} title={t("home.services_title")} linkLabel={t("common.view_all")} linkHref="/d/service" />
            <div className="mt-8">
              <ListingGrid cards={services} emptyText={t("home.no_services")} />
            </div>
          </div>
        </section>

        {/* Stores */}
        {stores.length > 0 && (
          <section className="mx-auto max-w-6xl px-4 py-16">
            <SectionHeader eyebrow={t("home.stores_eyebrow")} title={t("home.stores_title")} />
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {stores.map((store) => (
                <StoreCard key={store.slug} store={store} />
              ))}
            </div>
          </section>
        )}

        {/* Trust */}
        <section className="mx-auto max-w-6xl px-4 pt-4">
          <div className="grid gap-8 rounded-2xl border border-brand-100 bg-white p-8 sm:grid-cols-3">
            {trustPoints.map((point) => (
              <div key={point.title} className="flex gap-4">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gold-100 text-gold-800">
                  {point.icon}
                </span>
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
