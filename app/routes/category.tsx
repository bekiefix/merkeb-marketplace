import { data } from "react-router";
import { useCategoryName, useT } from "../i18n/useT";
import type { Route } from "./+types/category";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { CategoryNav } from "../components/CategoryNav";
import { ListingGrid } from "../components/ListingGrid";
import { SponsoredStrip } from "../components/SponsoredStrip";
import { getSponsored } from "../modules/catalog/sponsored.server";
import { SortSelect } from "../components/SortSelect";
import { getHeaderUser } from "../modules/auth/session.server";
import { findListings, getCategoryWithFamily, getTopCategories } from "../modules/catalog/listings.server";
import { DEPARTMENT_PAGES, readSort } from "../modules/catalog/browse";
import { breadcrumbLd, seoMeta, siteUrlFrom } from "../modules/seo/seo";
import { firstCardImage } from "../modules/seo/card-image";

export function meta({ loaderData, matches }: Route.MetaArgs) {
  if (!loaderData) return [{ title: "Category not found — Marzeneb" }, { name: "robots", content: "noindex" }];
  const { category, parent, cards } = loaderData;
  const siteUrl = siteUrlFrom(matches);
  const path = `/c/${category.slug}`;
  return seoMeta({
    siteUrl,
    path,
    title: `${category.name} in Ethiopia – Buy online | Marzeneb`,
    description: `Shop ${cards.length > 0 ? `${cards.length}+ ` : ""}${category.name.toLowerCase()} from trusted sellers across Ethiopia on Marzeneb. Compare prices, read reviews and order with delivery.`,
    image: firstCardImage(cards),
    noindex: cards.length === 0, // empty pages don't help anyone in Google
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

  const sort = readSort(new URL(request.url));
  const categoryIds = [family.category.id, ...family.children.map((c) => c.id)];
  const [categories, cards, sponsored] = await Promise.all([
    getTopCategories(supabase),
    findListings(supabase, { categoryIds, sort }),
    getSponsored(supabase, { categorySlug: family.category.slug }, 4),
  ]);

  return data(
    { headerUser, categories, ...family, cards, sponsored, sort, activeTop: family.parent?.slug ?? family.category.slug },
    { headers },
  );
}

export default function CategoryPage({ loaderData }: Route.ComponentProps) {
  const { headerUser, categories, category, parent, children, cards, sponsored, sort, activeTop } = loaderData;
  const t = useT();
  const catName = useCategoryName();

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <CategoryNav categories={categories} activeSlug={activeTop} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10">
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

        <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-ink">{catName(category.name)}</h1>
            <p className="mt-1 text-sm text-slate-600">
              {cards.length === 1 ? t("browse.listings_one") : t("browse.listings", { count: cards.length })}
            </p>
          </div>
          <SortSelect value={sort} />
        </div>

        {children.length > 0 && (
          <ul className="mt-6 flex flex-wrap gap-2">
            {children.map((c) => (
              <li key={c.slug}>
                <a href={`/c/${c.slug}`} className="block rounded-full border border-brand-200 bg-white px-4 py-1.5 text-sm text-brand-800 hover:border-brand-500">
                  {catName(c.name)}
                </a>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-8">
          <SponsoredStrip cards={sponsored} />
          <ListingGrid cards={cards} emptyText={t("browse.none_in_category", { name: catName(category.name) })} />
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
