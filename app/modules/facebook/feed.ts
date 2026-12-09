// Meta (Facebook/Instagram) product catalog feed — CSV in the format Meta
// Commerce Manager reads as a "scheduled data feed". Each row links back to
// the product on Marzeneb, so ads and catalog posts open the Marzeneb page.

export type FeedItem = {
  id: string; title: string; description: string; priceMinor: number; currency: string;
  inStock: boolean; condition: "new" | "used" | "refurbished"; link: string; imageLink: string | null; brand: string;
  category: string;
};

export const FEED_COLUMNS = ["id", "title", "description", "availability", "condition", "price", "link", "image_link", "brand", "product_type"] as const;

const clean = (s: string, max: number) => s.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
const cell = (s: string) => `"${s.replace(/"/g, '""')}"`;

export function feedPrice(minor: number, currency: string) {
  return `${(minor / 100).toFixed(2)} ${currency}`;
}

/** Adds the "came from Facebook" tag to a product address. */
export function withFacebookTag(url: string, medium: "catalog" | "share" | "marketplace") {
  const u = new URL(url);
  u.searchParams.set("utm_source", "facebook");
  u.searchParams.set("utm_medium", medium);
  return u.toString();
}

export function feedCsv(items: FeedItem[]) {
  const rows = items
    .filter((i) => i.imageLink) // Meta needs a picture for every item
    .map((i) => [
      i.id,
      clean(i.title, 150),
      clean(i.description || i.title, 5000),
      i.inStock ? "in stock" : "out of stock",
      i.condition,
      feedPrice(i.priceMinor, i.currency),
      withFacebookTag(i.link, "catalog"),
      i.imageLink ?? "",
      clean(i.brand, 100),
      clean(i.category, 200),
    ].map(cell).join(","));
  return [FEED_COLUMNS.join(","), ...rows].join("\n") + "\n";
}

/** Text a seller pastes into a manual Facebook Marketplace listing. */
export function marketplaceText(p: { title: string; priceMinor: number; description: string; link: string; storeName: string }) {
  const birr = (p.priceMinor / 100).toLocaleString("en", { maximumFractionDigits: 2 });
  return {
    title: clean(p.title, 100),
    price: birr,
    description: `${clean(p.description || p.title, 1500)}\n\nOrder safely on Marzeneb (${p.storeName}): ${withFacebookTag(p.link, "marketplace")}`,
  };
}
