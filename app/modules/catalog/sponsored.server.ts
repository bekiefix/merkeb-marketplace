// Sponsored (promoted) listings for search, department and category pages.
// The database picks running promotions at random (max 4).
import type { SupabaseClient } from "@supabase/supabase-js";
import { CARD_COLUMNS, toCard, type ListingCard, type ListingCardRow } from "./listings.server";

type Filter = { dept?: string | null; categorySlug?: string | null; q?: string | null };

export async function getSponsored(supabase: SupabaseClient, filter: Filter, max = 2): Promise<ListingCard[]> {
  const { data: picks, error } = await supabase.rpc("sponsored_listings", {
    dept: filter.dept || null,
    category_slug: filter.categorySlug || null,
    q: filter.q?.trim() ? filter.q.trim().slice(0, 100) : null,
    max_results: max,
  });
  if (error || !picks || (picks as unknown[]).length === 0) return [];

  const promoFor = new Map<string, string>();
  for (const p of picks as { promotion_id: string; listing_id: string }[]) promoFor.set(p.listing_id, p.promotion_id);

  const { data: rows } = await supabase
    .from("listings")
    .select(CARD_COLUMNS)
    .in("id", [...promoFor.keys()])
    .order("position", { referencedTable: "listing_images" })
    .limit(1, { referencedTable: "listing_images" });

  const cards = ((rows as unknown as (ListingCardRow & { id: string })[] | null) ?? []).map((row) => {
    const card = toCard(row);
    const sp = `?sp=${promoFor.get(row.id)}`; // lets the listing page count the click
    if (card.kind === "product") card.product = { ...card.product, href: `${card.product.href}${sp}`, sponsored: true };
    else card.service = { ...card.service, href: `${card.service.href}${sp}`, sponsored: true };
    return card;
  });

  // Count one view for each promotion shown (errors are ignored: never break the page)
  if (cards.length > 0) {
    await supabase.rpc("record_promotion_impressions", { promotion_ids: [...promoFor.values()] }).then(
      () => undefined,
      () => undefined,
    );
  }
  return cards;
}

const UUID = /^[0-9a-f-]{36}$/i;

/** Listing page: ?sp=<promotion id> means the visitor came from a sponsored card. */
export async function recordSponsoredClick(supabase: SupabaseClient, url: URL) {
  const sp = url.searchParams.get("sp");
  if (!sp || !UUID.test(sp)) return;
  await supabase.rpc("record_promotion_click", { target_promotion: sp }).then(
    () => undefined,
    () => undefined,
  );
}
