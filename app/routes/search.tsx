import { data, Form } from "react-router";
import type { Route } from "./+types/search";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { ListingGrid } from "../components/ListingGrid";
import { SponsoredStrip } from "../components/SponsoredStrip";
import { getSponsored } from "../modules/catalog/sponsored.server";
import { SearchFilters } from "../components/SearchFilters";
import { getHeaderUser } from "../modules/auth/session.server";
import { getFilterOptions, hasAnyFilter, readSearchFilters, searchListings } from "../modules/catalog/search.server";
import { useT } from "../i18n/useT";

export function meta({ loaderData }: Route.MetaArgs) {
  const q = loaderData?.filters.q;
  return [{ title: q ? `“${q}” — Search Marzeneb` : "Search — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers, headerUser } = await getHeaderUser(request);
  const filters = readSearchFilters(new URL(request.url));
  const [result, options, sponsored] = await Promise.all([
    searchListings(supabase, filters),
    getFilterOptions(supabase),
    getSponsored(supabase, { dept: filters.d, categorySlug: filters.c, q: filters.q }, 2),
  ]);
  // Count what people search for (only the words and the number of results — never who searched)
  if (filters.q && !result.failed) await supabase.rpc("log_search", { q: filters.q, result_count: result.total }).then(() => undefined, () => undefined);
  const activeCount = [filters.d, filters.c, filters.min || filters.max, filters.cond, filters.city].filter(Boolean).length;
  return data({ headerUser, filters, ...result, ...options, sponsored, activeCount, searched: hasAnyFilter(filters) }, { headers });
}

const SORTS = [
  { value: "relevance", label: "sort.relevance" },
  { value: "newest", label: "sort.newest" },
  { value: "price-asc", label: "sort.price_asc" },
  { value: "price-desc", label: "sort.price_desc" },
] as const;

export default function SearchPage({ loaderData }: Route.ComponentProps) {
  const { headerUser, filters, cards, total, failed, categories, cities, activeCount, searched, sponsored } = loaderData;
  const sorts = filters.q ? SORTS : SORTS.filter((s) => s.value !== "relevance");
  const t = useT();
  const countText = `${total >= 200 ? t("search.results", { count: "200+" }) : total === 1 ? t("search.result_one") : t("search.results", { count: total })}${total > cards.length ? ` · ${t("search.showing", { count: cards.length })}` : ""}`;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} query={filters.q} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-ink sm:text-3xl">
              {filters.q ? t("search.results_for", { q: filters.q }) : t("search.browse_all")}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {failed ? t("search.unavailable") : countText}
            </p>
          </div>

          {/* Sort keeps every current filter */}
          <Form method="get" action="/search" className="flex items-center gap-2 text-sm">
            {Object.entries(filters).map(([k, v]) => (k !== "sort" && v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
            <label htmlFor="s-sort" className="text-slate-600">
              {t("browse.sort_by")}
            </label>
            <select
              id="s-sort"
              name="sort"
              defaultValue={filters.sort}
              onChange={(e) => e.currentTarget.form?.requestSubmit()}
              className="rounded-full border border-brand-200 bg-white px-3 py-1.5"
            >
              {sorts.map((s) => (
                <option key={s.value} value={s.value}>
                  {t(s.label)}
                </option>
              ))}
            </select>
          </Form>
        </div>

        <div className="mt-6 grid gap-6 md:grid-cols-[240px_1fr]">
          <aside>
            <SearchFilters filters={filters} categories={categories} cities={cities} activeCount={activeCount} />
          </aside>
          <section>
            <SponsoredStrip cards={sponsored} />
            {cards.length === 0 && searched ? (
              <div className="rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
                <p className="text-4xl" aria-hidden="true">🔍</p>
                <p className="mt-3 font-semibold text-ink">{t("search.no_results")}</p>
                <p className="mt-1 text-sm text-slate-600">{t("search.no_results_tip")}</p>
                <a href="/search" className="mt-4 inline-block text-sm font-semibold text-brand-700">
                  {t("search.clear")}
                </a>
              </div>
            ) : (
              <ListingGrid cards={cards} emptyText={t("search.nothing")} />
            )}
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
