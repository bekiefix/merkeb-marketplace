// Listing database queries and conversions to card data (server-only).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CurrencyCode } from "../../lib/money";
import type { ProductSummary, ServiceSummary } from "./types";

export type ListingRow = {
  id: string;
  slug: string;
  title: string;
  department: "physical" | "digital" | "service";
  price_minor: number;
  compare_at_price_minor: number | null;
  currency: CurrencyCode;
  delivery_days: number | null;
  delivery_note: string | null;
  categories: { name: string } | null;
};

const LISTING_COLUMNS =
  "id, slug, title, department, price_minor, compare_at_price_minor, currency, delivery_days, delivery_note, categories(name)";

/** Active listings of one store, newest first. */
export async function getActiveStoreListings(supabase: SupabaseClient, storeId: string) {
  const { data } = await supabase
    .from("listings")
    .select(LISTING_COLUMNS)
    .eq("store_id", storeId)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(60);
  return (data as unknown as ListingRow[] | null) ?? [];
}

type StoreInfo = { name: string; slug: string; verified: boolean; city: string | null; initials: string };

export function toProductSummary(row: ListingRow, store: StoreInfo): ProductSummary {
  return {
    slug: row.slug,
    title: row.title,
    department: row.department === "digital" ? "digital" : "physical",
    category: row.categories?.name ?? "",
    price: { amountMinor: row.price_minor, currency: row.currency },
    originalPrice: row.compare_at_price_minor
      ? { amountMinor: row.compare_at_price_minor, currency: row.currency }
      : undefined,
    rating: 0,
    reviewCount: 0,
    store: { name: store.name, verified: store.verified },
    deliveryNote: row.delivery_note ?? (row.department === "digital" ? "Instant download" : ""),
  };
}

export function toServiceSummary(row: ListingRow, store: StoreInfo): ServiceSummary {
  return {
    slug: row.slug,
    title: row.title,
    category: row.categories?.name ?? "",
    startingPrice: { amountMinor: row.price_minor, currency: row.currency },
    deliveryDays: row.delivery_days ?? 1,
    rating: 0,
    reviewCount: 0,
    seller: { name: store.name, initials: store.initials, verified: store.verified, city: store.city ?? "" },
  };
}
