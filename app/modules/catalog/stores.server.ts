// Store database queries (server-only).
import type { SupabaseClient } from "@supabase/supabase-js";

export const STORE_COLUMNS =
  "id, owner_id, slug, name, tagline, description, city, status, verification_status, review_count, rating_sum, created_at, logo_path, cover_path";

export type StoreRow = {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  city: string | null;
  status: "active" | "suspended";
  verification_status: "unverified" | "pending" | "verified" | "rejected";
  review_count: number;
  rating_sum: number;
  created_at: string;
  owner_id: string;
  logo_path: string | null;
  cover_path: string | null;
};

/** The signed-in seller's own store (or null). */
export async function getMyStore(supabase: SupabaseClient, userId: string) {
  const { data } = await supabase.from("stores").select(STORE_COLUMNS).eq("owner_id", userId).maybeSingle();
  return (data as StoreRow | null) ?? null;
}

/** A public store by its web address. Row-level security hides suspended stores. */
export async function getStoreBySlug(supabase: SupabaseClient, slug: string) {
  const { data } = await supabase.from("stores").select(STORE_COLUMNS).eq("slug", slug).maybeSingle();
  return (data as StoreRow | null) ?? null;
}

export { storeInitials } from "./store-utils";
