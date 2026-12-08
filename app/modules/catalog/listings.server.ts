import { profileImageUrl } from "../profiles/photos.server";
// Public catalog queries (server-only): what buyers browse.
// Row-level security already hides drafts, paused/removed listings and
// suspended stores from everyone except the owner.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CurrencyCode } from "../../lib/money";
import type { CategoryLink, ProductSummary, ServiceSummary, StoreSummary } from "./types";
import { storeInitials } from "./store-utils";
import { publicImageUrl } from "./images.server";

import { DEPARTMENT_PAGES, readSort, SORT_OPTIONS, type Department, type SortOption } from "./browse";
export { DEPARTMENT_PAGES, readSort, SORT_OPTIONS, type Department, type SortOption };

type StoreEmbed = {
  id: string;
  name: string;
  slug: string;
  city: string | null;
  verification_status: string;
  status: string;
  logo_path: string | null;
};

export type ListingCardRow = {
  id: string;
  slug: string;
  title: string;
  department: Department;
  price_minor: number;
  compare_at_price_minor: number | null;
  currency: CurrencyCode;
  delivery_days: number | null;
  delivery_note: string | null;
  review_count: number;
  rating_sum: number;
  categories: { name: string; slug: string } | null;
  stores: StoreEmbed;
  listing_images: { thumb_path: string }[] | null;
};

export const CARD_COLUMNS =
  "id, slug, title, department, price_minor, compare_at_price_minor, currency, delivery_days, delivery_note, review_count, rating_sum, created_at, categories(name, slug), stores!inner(id, name, slug, city, verification_status, status, logo_path), listing_images(thumb_path, position)";

export type ListingCard =
  | { kind: "product"; product: ProductSummary }
  | { kind: "service"; service: ServiceSummary };

export function listingHref(storeSlug: string, listingSlug: string) {
  return `/store/${storeSlug}/${listingSlug}`;
}

/** Average stars for display, e.g. 7 stars / 2 reviews → 3.5 */
export function averageRating(sum: number, count: number) {
  return count > 0 ? Math.round((sum * 10) / count) / 10 : 0;
}

/** Database row → card data for ProductCard / ServiceCard. */
export function toCard(row: ListingCardRow): ListingCard {
  const rating = averageRating(row.rating_sum, row.review_count);
  const store = row.stores;
  const verified = store.verification_status === "verified";
  const href = listingHref(store.slug, row.slug);
  const category = row.categories?.name ?? "";

  if (row.department === "service") {
    return {
      kind: "service",
      service: {
        id: row.id,
        slug: row.slug,
        href,
        title: row.title,
        category,
        startingPrice: { amountMinor: row.price_minor, currency: row.currency },
        deliveryDays: row.delivery_days ?? 1,
        rating,
        reviewCount: row.review_count,
        seller: { name: store.name, initials: storeInitials(store.name), verified, city: store.city ?? "", logoUrl: profileImageUrl(store.logo_path) },
      },
    };
  }
  return {
    kind: "product",
    product: {
      id: row.id,
      slug: row.slug,
      href,
      title: row.title,
      department: row.department,
      category,
      price: { amountMinor: row.price_minor, currency: row.currency },
      originalPrice: row.compare_at_price_minor
        ? { amountMinor: row.compare_at_price_minor, currency: row.currency }
        : undefined,
      rating,
      reviewCount: row.review_count,
      store: { name: store.name, verified, logoUrl: profileImageUrl(store.logo_path) },
      deliveryNote: row.delivery_note ?? (row.department === "digital" ? "Instant download" : ""),
      imageUrl: row.listing_images?.[0] ? publicImageUrl(row.listing_images[0].thumb_path) : undefined,
    },
  };
}

type ListingQuery = {
  departments?: Department[];
  categoryIds?: number[];
  storeId?: string;
  excludeId?: string;
  /** Exactly these listings, kept in this order (e.g. the "popular" ranking). */
  ids?: string[];
  /** Only discounted listings (with a "was" price). */
  deals?: boolean;
  /** Price range in minor units (cents / santim). */
  minPrice?: number;
  maxPrice?: number;
  city?: string;
  verifiedOnly?: boolean;
  sort?: SortOption;
  limit?: number;
};

/** Active listings, filtered and sorted. */
export async function findListings(supabase: SupabaseClient, q: ListingQuery = {}): Promise<ListingCard[]> {
  let query = supabase
    .from("listings")
    .select(CARD_COLUMNS)
    .eq("status", "active")
    .eq("stores.status", "active")
    // Only the cover photo (lowest position) for each card
    .order("position", { referencedTable: "listing_images" })
    .limit(1, { referencedTable: "listing_images" });

  if (q.departments?.length) query = query.in("department", q.departments);
  if (q.categoryIds?.length) query = query.in("category_id", q.categoryIds);
  if (q.storeId) query = query.eq("store_id", q.storeId);
  if (q.excludeId) query = query.neq("id", q.excludeId);
  if (q.ids) query = query.in("id", q.ids.length ? q.ids : ["00000000-0000-0000-0000-000000000000"]);
  if (q.deals) query = query.not("compare_at_price_minor", "is", null);
  if (q.minPrice != null) query = query.gte("price_minor", q.minPrice);
  if (q.maxPrice != null) query = query.lte("price_minor", q.maxPrice);
  if (q.city) query = query.eq("stores.city", q.city);
  if (q.verifiedOnly) query = query.eq("stores.verification_status", "verified");

  const sort = q.sort ?? "newest";
  query =
    sort === "price-asc"
      ? query.order("price_minor", { ascending: true })
      : sort === "price-desc"
        ? query.order("price_minor", { ascending: false })
        : query.order("created_at", { ascending: false });

  const { data } = await query.limit(q.limit ?? 48);
  const rows = (data as unknown as ListingCardRow[] | null) ?? [];
  if (q.ids && !q.sort) {
    const order = new Map(q.ids.map((id, i) => [id, i]));
    rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }
  return rows.map(toCard);
}

/** Top-level categories for the category bar. */
export async function getTopCategories(supabase: SupabaseClient): Promise<CategoryLink[]> {
  const { data } = await supabase
    .from("categories")
    .select("slug, name, department, sort_order")
    .is("parent_id", null)
    .order("department")
    .order("sort_order");
  return (data ?? []).map((c) => ({ slug: c.slug as string, name: c.name as string }));
}

export type CategoryRow = { id: number; slug: string; name: string; department: Department; parent_id: number | null };

/** A category, its parent (if any) and its subcategories. */
export async function getCategoryWithFamily(supabase: SupabaseClient, slug: string) {
  const { data: category } = await supabase
    .from("categories")
    .select("id, slug, name, department, parent_id")
    .eq("slug", slug)
    .maybeSingle();
  if (!category) return null;
  const cat = category as CategoryRow;

  const [{ data: children }, { data: parent }] = await Promise.all([
    supabase.from("categories").select("id, slug, name, department, parent_id").eq("parent_id", cat.id).order("sort_order"),
    cat.parent_id
      ? supabase.from("categories").select("id, slug, name, department, parent_id").eq("id", cat.parent_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  return {
    category: cat,
    parent: (parent as CategoryRow | null) ?? null,
    children: (children as CategoryRow[] | null) ?? [],
  };
}

/** Categories in one department (for department pages). */
export async function getDepartmentCategories(supabase: SupabaseClient, department: Department) {
  const { data } = await supabase
    .from("categories")
    .select("id, slug, name, department, parent_id")
    .eq("department", department)
    .is("parent_id", null)
    .order("sort_order");
  return (data as CategoryRow[] | null) ?? [];
}

/** Newest active stores, as StoreCard data. */
export async function getNewestStores(supabase: SupabaseClient, limit = 6): Promise<StoreSummary[]> {
  const { data } = await supabase
    .from("stores")
    .select("slug, name, city, tagline, verification_status, review_count, rating_sum, logo_path, cover_path")
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((s) => ({
    slug: s.slug as string,
    name: s.name as string,
    city: (s.city as string | null) ?? "",
    verified: s.verification_status === "verified",
    rating: averageRating(s.rating_sum as number, s.review_count as number),
    reviewCount: s.review_count as number,
    followerCount: 0,
    tagline: (s.tagline as string | null) ?? "",
    initials: storeInitials(s.name as string),
    logoUrl: profileImageUrl(s.logo_path as string | null),
    coverUrl: profileImageUrl(s.cover_path as string | null),
  }));
}

export type PublicReview = {
  id: string;
  reviewer_name: string;
  rating: number;
  comment: string | null;
  seller_reply: string | null;
  seller_replied_at: string | null;
  created_at: string;
};
// NOTE: never select "*" from reviews — buyer_id is private and the database refuses it.
export const REVIEW_COLUMNS = "id, reviewer_name, rating, comment, seller_reply, seller_replied_at, created_at";

/** Latest published reviews of a listing (or a whole store). */
export async function getReviews(supabase: SupabaseClient, filter: { listingId?: string; storeId?: string }, limit = 20) {
  let q = supabase.from("reviews").select(REVIEW_COLUMNS).eq("status", "published").order("created_at", { ascending: false }).limit(limit);
  if (filter.listingId) q = q.eq("listing_id", filter.listingId);
  if (filter.storeId) q = q.eq("store_id", filter.storeId);
  const { data } = await q;
  return (data as PublicReview[] | null) ?? [];
}
