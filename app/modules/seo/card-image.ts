import type { ListingCard } from "../catalog/listings.server";

/** The first photo among listing cards (for link previews). */
export function firstCardImage(cards: ListingCard[]): string | null {
  for (const c of cards) {
    const url = c.kind === "product" ? c.product.imageUrl : undefined;
    if (url) return url;
  }
  return null;
}
