import { data } from "react-router";
import type { Route } from "./+types/api.menu";
import { createSupabaseServerClient } from "../lib/supabase.server";
import { findListings, getCategoryWithFamily } from "../modules/catalog/listings.server";
import { getPopular } from "../modules/design/design.server";

// Mega menu: subcategories and 4 popular items of one category (loaded when the menu opens).
export async function loader({ request, params }: Route.LoaderArgs) {
  if (!/^[a-z0-9-]{1,60}$/.test(params.slug)) throw new Response("Not found", { status: 404 });
  const { supabase } = createSupabaseServerClient(request);
  const family = await getCategoryWithFamily(supabase, params.slug);
  if (!family) throw new Response("Not found", { status: 404 });
  const ids = [family.category.id, ...family.children.map((c) => c.id)];
  let cards = await getPopular(supabase, { categoryIds: ids, limit: 4 }).catch(() => []);
  if (cards.length < 4) {
    const newest = await findListings(supabase, { categoryIds: ids, limit: 8 });
    const seen = new Set(cards.map((c) => (c.kind === "product" ? c.product.href : c.service.href)));
    cards = [...cards, ...newest.filter((c) => !seen.has(c.kind === "product" ? c.product.href : c.service.href))].slice(0, 4);
  }
  return data(
    {
      category: { slug: family.category.slug, name: family.category.name },
      children: family.children.map((c) => ({ slug: c.slug, name: c.name })),
      cards,
    },
    { headers: { "Cache-Control": "public, max-age=300" } },
  );
}
