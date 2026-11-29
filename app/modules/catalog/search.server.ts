// Search (server-only). Uses the database function public.search_listings.
import type { SupabaseClient } from "@supabase/supabase-js";
import { CARD_COLUMNS, toCard, type ListingCard, type ListingCardRow } from "./listings.server";
import { parseMoneyToMinor } from "./listing-form";

export type SearchSort = "relevance" | "newest" | "price-asc" | "price-desc";

export type SearchFilters = {
  q: string;
  d: "" | "physical" | "digital" | "service";
  c: string;
  min: string;
  max: string;
  cond: "" | "new" | "used" | "refurbished";
  city: string;
  sort: SearchSort;
};

/** Reads filters from the address bar, ignoring anything invalid. */
export function readSearchFilters(url: URL): SearchFilters {
  const p = url.searchParams;
  const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T) =>
    allowed.includes(value as T) ? (value as T) : fallback;
  const q = (p.get("q") ?? "").trim().slice(0, 100);
  return {
    q,
    d: pick(p.get("d"), ["", "physical", "digital", "service"] as const, ""),
    c: /^[a-z0-9-]{1,60}$/.test(p.get("c") ?? "") ? (p.get("c") as string) : "",
    min: (p.get("min") ?? "").slice(0, 15),
    max: (p.get("max") ?? "").slice(0, 15),
    cond: pick(p.get("cond"), ["", "new", "used", "refurbished"] as const, ""),
    city: (p.get("city") ?? "").trim().slice(0, 80),
    sort: pick(p.get("sort"), ["relevance", "newest", "price-asc", "price-desc"] as const, q ? "relevance" : "newest"),
  };
}

export function hasAnyFilter(f: SearchFilters) {
  return Boolean(f.q || f.d || f.c || f.min || f.max || f.cond || f.city);
}

const PAGE_SIZE = 48;

export async function searchListings(supabase: SupabaseClient, f: SearchFilters) {
  const minPrice = f.min ? parseMoneyToMinor(f.min) : undefined;
  const maxPrice = f.max ? parseMoneyToMinor(f.max) : undefined;

  const { data: ranked, error } = await supabase.rpc("search_listings", {
    q: f.q || null,
    dept: f.d || null,
    category_slug: f.c || null,
    min_price: minPrice ?? null,
    max_price: maxPrice ?? null,
    cond: f.cond || null,
    city: f.city || null,
    sort: f.sort === "relevance" && !f.q ? "newest" : f.sort,
  });
  if (error || !ranked) return { cards: [] as ListingCard[], total: 0, failed: Boolean(error) };

  const order = new Map<string, number>();
  for (const r of ranked as { listing_id: string; sort_position: number }[]) order.set(r.listing_id, r.sort_position);
  const ids = [...order.keys()].slice(0, PAGE_SIZE);
  if (ids.length === 0) return { cards: [], total: 0, failed: false };

  const { data: rows } = await supabase
    .from("listings")
    .select(CARD_COLUMNS)
    .in("id", ids)
    .order("position", { referencedTable: "listing_images" })
    .limit(1, { referencedTable: "listing_images" });

  const sorted = ((rows as unknown as (ListingCardRow & { id: string })[] | null) ?? []).sort(
    (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
  );
  return { cards: sorted.map(toCard), total: order.size, failed: false };
}

export type FilterCategory = { slug: string; name: string; department: string; parentSlug: string | null };

/** Everything the filter panel needs: categories and cities that have stores. */
export async function getFilterOptions(supabase: SupabaseClient) {
  const [{ data: cats }, { data: stores }] = await Promise.all([
    supabase.from("categories").select("id, slug, name, department, parent_id, sort_order").order("sort_order"),
    supabase.from("stores").select("city").eq("status", "active").not("city", "is", null).limit(1000),
  ]);
  const all = (cats ?? []) as { id: number; slug: string; name: string; department: string; parent_id: number | null }[];
  const bySlug = new Map(all.map((c) => [c.id, c.slug]));
  const categories: FilterCategory[] = [];
  for (const parent of all.filter((c) => c.parent_id === null)) {
    categories.push({ slug: parent.slug, name: parent.name, department: parent.department, parentSlug: null });
    for (const child of all.filter((c) => c.parent_id === parent.id)) {
      categories.push({ slug: child.slug, name: child.name, department: child.department, parentSlug: bySlug.get(parent.id) ?? null });
    }
  }
  const cities = [...new Set((stores ?? []).map((s) => (s.city as string).trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
  return { categories, cities };
}
