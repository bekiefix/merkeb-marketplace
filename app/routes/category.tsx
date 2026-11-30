import { data } from "react-router";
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

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: "Category not found — Merkeb" }];
  return [
    { title: `${loaderData.category.name} — Merkeb` },
    { name: "description", content: `Shop ${loaderData.category.name} from sellers across Ethiopia on Merkeb.` },
  ];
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
  const dept = DEPARTMENT_PAGES[category.department];

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <CategoryNav categories={categories} activeSlug={activeTop} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10">
        {/* Breadcrumb */}
        <nav aria-label="Breadcrumb" className="text-sm text-slate-600">
          <a href="/" className="hover:text-brand-700">Home</a>
          <span className="mx-2">/</span>
          <a href={`/d/${category.department}`} className="hover:text-brand-700">{dept.title}</a>
          {parent && (
            <>
              <span className="mx-2">/</span>
              <a href={`/c/${parent.slug}`} className="hover:text-brand-700">{parent.name}</a>
            </>
          )}
        </nav>

        <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-ink">{category.name}</h1>
            <p className="mt-1 text-sm text-slate-600">
              {cards.length} {cards.length === 1 ? "listing" : "listings"}
            </p>
          </div>
          <SortSelect value={sort} />
        </div>

        {children.length > 0 && (
          <ul className="mt-6 flex flex-wrap gap-2">
            {children.map((c) => (
              <li key={c.slug}>
                <a href={`/c/${c.slug}`} className="block rounded-full border border-brand-200 bg-white px-4 py-1.5 text-sm text-brand-800 hover:border-brand-500">
                  {c.name}
                </a>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-8">
          <SponsoredStrip cards={sponsored} />
          <ListingGrid cards={cards} emptyText={`No ${category.name.toLowerCase()} listed yet.`} />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Category not found</h1>
      <a href="/" className="mt-6 font-semibold text-brand-700">← Back to Merkeb</a>
    </div>
  );
}
