import { data } from "react-router";
import { useCategoryName, useT } from "../i18n/useT";
import type { Route } from "./+types/department";
import { breadcrumbLd, seoMeta, siteUrlFrom } from "../modules/seo/seo";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { CategoryNav } from "../components/CategoryNav";
import { ListingGrid } from "../components/ListingGrid";
import { SponsoredStrip } from "../components/SponsoredStrip";
import { getSponsored } from "../modules/catalog/sponsored.server";
import { SortSelect } from "../components/SortSelect";
import { getHeaderUser } from "../modules/auth/session.server";
import { findListings, getDepartmentCategories, getTopCategories } from "../modules/catalog/listings.server";
import { DEPARTMENT_PAGES, readSort, type Department } from "../modules/catalog/browse";

export function meta({ loaderData, matches, params }: Route.MetaArgs) {
  if (!loaderData) return [{ title: "Not found — Marzeneb" }, { name: "robots", content: "noindex" }];
  const siteUrl = siteUrlFrom(matches);
  return seoMeta({
    siteUrl,
    path: `/d/${params.department}`,
    title: `${loaderData.page.title} in Ethiopia | Marzeneb`,
    description: loaderData.page.intro,
    jsonLd: [breadcrumbLd(siteUrl, [{ name: "Marzeneb", path: "/" }, { name: loaderData.page.title, path: `/d/${params.department}` }])],
  });
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const department = params.department as Department;
  if (!(department in DEPARTMENT_PAGES)) throw new Response("Not found", { status: 404 });

  const { supabase, headers, headerUser } = await getHeaderUser(request);
  const sort = readSort(new URL(request.url));
  const [categories, deptCategories, cards, sponsored] = await Promise.all([
    getTopCategories(supabase),
    getDepartmentCategories(supabase, department),
    findListings(supabase, { departments: [department], sort }),
    getSponsored(supabase, { dept: department }, 4),
  ]);
  return data(
    { headerUser, categories, deptCategories, cards, sponsored, sort, page: DEPARTMENT_PAGES[department], department },
    { headers },
  );
}

export default function DepartmentPage({ loaderData }: Route.ComponentProps) {
  const { headerUser, categories, deptCategories, cards, sponsored, sort, department } = loaderData;
  const t = useT();
  const catName = useCategoryName();
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <CategoryNav categories={categories} />
      <main className="flex-1">
        <section className="bg-brand-700 text-white">
          <div className="mx-auto max-w-6xl px-4 py-12">
            <h1 className="text-3xl font-bold sm:text-4xl">{t(`dept.${department}`)}</h1>
            <p className="mt-2 max-w-2xl text-brand-100">{t(`dept.${department}_intro`)}</p>
            <ul className="mt-6 flex flex-wrap gap-2">
              {deptCategories.map((c) => (
                <li key={c.slug}>
                  <a href={`/c/${c.slug}`} className="block rounded-full bg-brand-600 px-4 py-1.5 text-sm hover:bg-brand-500">
                    {catName(c.name)}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section className="mx-auto max-w-6xl px-4 py-10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm text-slate-600">
              {cards.length === 1 ? t("browse.listings_one") : t("browse.listings", { count: cards.length })}
            </p>
            <SortSelect value={sort} />
          </div>
          <div className="mt-6">
            <SponsoredStrip cards={sponsored} />
            <ListingGrid cards={cards} emptyText={t("browse.nothing_here")} />
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

export function ErrorBoundary() {
  const t = useT();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">{t("browse.page_not_found")}</h1>
      <a href="/" className="mt-6 font-semibold text-brand-700"><span className="inline-block rtl:rotate-180">←</span> {t("browse.back")}</a>
    </div>
  );
}
