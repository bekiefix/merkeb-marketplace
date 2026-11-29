// Wishlist (server-only).
import type { SupabaseClient } from "@supabase/supabase-js";
import { CARD_COLUMNS, toCard, type ListingCard, type ListingCardRow } from "../catalog/listings.server";

export async function isSaved(supabase: SupabaseClient, userId: string, listingId: string) {
  const { data } = await supabase
    .from("wishlist_items")
    .select("listing_id")
    .eq("user_id", userId)
    .eq("listing_id", listingId)
    .maybeSingle();
  return Boolean(data);
}

export async function toggleWishlist(supabase: SupabaseClient, userId: string, listingId: string) {
  if (await isSaved(supabase, userId, listingId)) {
    await supabase.from("wishlist_items").delete().eq("user_id", userId).eq("listing_id", listingId);
    return { saved: false, message: "Removed from your wishlist." };
  }
  const { error } = await supabase.from("wishlist_items").insert({ user_id: userId, listing_id: listingId });
  if (error) {
    return { saved: false, message: /own listing/i.test(error.message) ? "This is your own listing." : "Couldn't save this item." };
  }
  return { saved: true, message: "Saved to your wishlist." };
}

/** Saved items that are still available, newest first. */
export async function getWishlist(supabase: SupabaseClient, userId: string): Promise<{ cards: ListingCard[]; hiddenCount: number }> {
  const { data: saved } = await supabase
    .from("wishlist_items")
    .select("listing_id, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);
  const ids = (saved ?? []).map((r) => r.listing_id as string);
  if (ids.length === 0) return { cards: [], hiddenCount: 0 };

  const { data: rows } = await supabase
    .from("listings")
    .select(CARD_COLUMNS)
    .in("id", ids)
    .eq("status", "active")
    .eq("stores.status", "active")
    .order("position", { referencedTable: "listing_images" })
    .limit(1, { referencedTable: "listing_images" });
  const order = new Map(ids.map((id, i) => [id, i]));
  const list = ((rows as unknown as (ListingCardRow & { id: string })[] | null) ?? []).sort(
    (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
  );
  return { cards: list.map(toCard), hiddenCount: ids.length - list.length };
}
