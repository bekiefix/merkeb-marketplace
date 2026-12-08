import { data } from "react-router";
import { useCategoryName, useT } from "../i18n/useT";
import type { Route } from "./+types/category";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { CategoryNav } from "../components/CategoryNav";
import { ListingGrid } from "../components/ListingGrid";
import { SponsoredStrip } from "../components/SponsoredStrip";
import { Slideshow } from "../components/Slideshow";
import { CategoryFilters } from "../components/CategoryFilters";
import { getSponsored } from "../modules/catalog/sponsored.server";
import { SortSelect } from "../components/SortSelect";
import { getHeaderUser } from "../modules/auth/session.server";
import { findListings, getCategoryWithFamily, getTopCategories } from "../modules/catalog/listings.server";
import { getFilterOptions } from "../modules/catalog/search.server";
import { getPopular } from "../modules/design/design.server";
import { readSort } from "../modules/catalog/browse";
import { activeFilterCount, filterParams, readCategoryFilters, toMinor } from "../modules/catalog/category-filters";
import { breadcrumbLd, seoMeta, siteUrlFrom } from "../modules/seo/seo";
import { firstCardImage } from "../modules/seo/card-image";

export function meta({ loaderData, matches }: Route.MetaArgs) {
  if (!loaderData) return [{ title: "Category not found — Marzeneb" }, { name: "robots", content: "noindex" }];
  const { category, parent, cards, filtered } = loaderData;
  const siteUrl = siteUrlFrom(matches);
  const path = `/c/${category.slug}`;
  return seoMeta({
    siteUrl,
    path,
    title: `${category.name} in Ethiopia – Buy online | Marzeneb`,
    description: `Shop ${cards.length > 0 ? `${cards.length}+ ` : ""}${category.name.toLowerCase()} from trusted sellers across Ethiopia on Marzeneb. Compare prices, read reviews and order with delivery.`,
    image: firstCardImage(cards),
    // Empty pages and filtered copies of the page don't help anyone in Google
    noindex: cards.length === 0 || filtered,
    jsonLd: [
      breadcrumbLd(siteUrl, [
        { name: "Marzeneb", path: "/" },
        ...(parent ? [{ name: parent.name, path: `/c/${parent.slug}` }] : []),
        { name: category.name, path },
      ]),
    ],
  });
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { supabase, headers, headerUser } = await getHeaderUser(request);
  const family = await getCategoryWithFamily(supabase, params.slug);
  if (!family) throw new Response("Category not found", { status: 404, headers });

  const url = new URL(request.url);
  const sort = readSort(url);
  const filters = readCategoryFilters(url);
  const categoryIds = [family.category.id, ...family.children.map((c) => c.id)];
  const [categories, cards, sponsored, popular, options, siblings] = await Promise.all([
    getTopCategories(supabase),
    findListings(supabase, {
      categoryIds, sort, deals: filters.deals, verifiedOnly: filters.verified, city: filters.city || undefined,
      minPrice: toMinor(filters.min), maxPrice: toMinor(filters.max),
    }),
    getSponsored(supabase, { categorySlug: family.category.slug }, 4),
    getPopular(supabase, { categoryIds, limit: 6 }).catch(() => []),
    getFilterOptions(supabase),
    family.parent ? getCategoryWithFamily(supabase, family.parent.slug).then((p) => p?.children ?? []) : Promise.resolve([]),
  ]);

  // Slideshow: popular items here; a new category shows its newest items instead
  const slideCards = popular.length >= 2 ? popular : cards.slice(0, 6);
  const sideList = family.children.length > 0 ? family.children : siblings;

  return data(
    {
      headerUser, categories, ...family, cards, sponsored, sort, filters, slideCards,
      cities: options.cities,
      sideList: sideList.map((c) => ({ slug: c.slug, name: c.name })),
      filtered: activeFilterCount(filters) > 0,
      activeTop: family.parent?.slug ?? family.category.slug,
    },
    { headers },
  );
}

export default function CategoryPage({ loaderData }: Route.ComponentProps) {
  const { headerUser, categories, category, parent, cards, sponsored, sort, filters, slideCards, cities, sideList, activeTop } = loaderData;
  const t = useT();
  const catName = useCategoryName();
  const name = catName(category.name);

  return (
    <div className="flex min-h-screen flex-col bg-slate-100">
      <SiteHeader user={headerUser} />
      <CategoryNav categories={categories} activeSlug={activeTop} />

      {slideCards.length > 0 && (
        <div className="mx-auto w-full max-w-7xl">
          <h2 className="px-4 pb-1 pt-4 text-sm font-semibold uppercase tracking-wide text-gold-800">{t("cat.popular_in", { name })}</h2>
          <Slideshow label={t("cat.popular_in", { name })} slides={slideCards.map((card, i) => ({ kind: "listing" as const, id: `p${i}`, card }))} />
        </div>
      )}

      <main className="mx-auto w-full max-w-7xl flex-1 px-3 py-6 sm:px-4">
        {/* Breadcrumb */}
        <nav aria-label={t("browse.breadcrumb")} className="text-sm text-slate-600">
          <a href="/" className="hover:text-brand-700">{t("browse.home")}</a>
          <span className="mx-2">/</span>
          <a href={`/d/${category.department}`} className="hover:text-brand-700">{t(`dept.${category.department}`)}</a>
          {parent && (
            <>
              <span className="mx-2">/</span>
              <a href={`/c/${parent.slug}`} className="hover:text-brand-700">{catName(parent.name)}</a>
            </>
          )}
        </nav>

        <div className="mt-4 grid gap-6 lg:grid-cols-[16rem_1fr]">
          <CategoryFilters slug={category.slug} family={sideList} currentSlug={category.slug} filters={filters} cities={cities} sort={sort} />

          <div className="min-w-0">
            <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl bg-white p-4 shadow-sm">
              <div>
                <h1 className="text-2xl font-bold text-ink sm:text-3xl">{name}</h1>
                <p className="mt-1 text-sm text-slate-600">
                  {cards.length === 1 ? t("browse.listings_one") : t("browse.listings", { count: cards.length })}
                </p>
              </div>
              <SortSelect value={sort} keep={filterParams(filters)} />
            </div>

            <div className="mt-6">
              <SponsoredStrip cards={sponsored} />
              <ListingGrid cards={cards} emptyText={t("browse.none_in_category", { name })} />
            </div>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

export function ErrorBoundary() {
  const t = useT();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">{t("browse.category_not_found")}</h1>
      <a href="/" className="mt-6 font-semibold text-brand-700"><span className="inline-block rtl:rotate-180">←</span> {t("browse.back")}</a>
    </div>
  );
}
