// Search-engine helpers (no server imports — used by pages and tests).
//
// Pages call these from their `meta` function so every product, store and
// category gets: a clear title, a description, a canonical address, share
// previews (Telegram, Facebook, WhatsApp, X) and Google "rich result" data.
import type { MetaDescriptor } from "react-router";

export const SITE_NAME = "Marzeneb";
export const DEFAULT_DESCRIPTION =
  "Marzeneb is Ethiopia's multi-vendor marketplace: buy and sell products, digital goods and services from trusted local stores.";

/** The public site address, from the root loader (e.g. https://marzeneb.com). */
export function siteUrlFrom(matches: readonly unknown[]): string {
  for (const m of matches) {
    const d = m as { id?: string; data?: { siteUrl?: unknown }; loaderData?: { siteUrl?: unknown } } | undefined;
    const value = d?.loaderData?.siteUrl ?? d?.data?.siteUrl;
    if (d?.id === "root" && typeof value === "string") return value;
  }
  return "";
}

/** Plain, single-line text cut at a word boundary (for descriptions). */
export function cleanText(text: string | null | undefined, max = 155) {
  const plain = (text ?? "").replace(/[\u0000-\u001f]+/g, " ").replace(/[*_#>`~]+/g, "").replace(/\s+/g, " ").trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[,.;:\s-]+$/, "")}…`;
}

type PageSeo = {
  siteUrl: string;
  path: string; // "/store/abc" — the canonical page (no tracking or filter parameters)
  title: string;
  description: string;
  image?: string | null;
  type?: "website" | "product" | "profile";
  noindex?: boolean;
  jsonLd?: object[];
};

/** Everything a page puts in <head> for search engines and link previews. */
export function seoMeta(p: PageSeo): MetaDescriptor[] {
  const url = p.siteUrl ? `${p.siteUrl}${p.path}` : p.path;
  const description = cleanText(p.description) || DEFAULT_DESCRIPTION;
  const tags: MetaDescriptor[] = [
    { title: p.title },
    { name: "description", content: description },
    { tagName: "link", rel: "canonical", href: url },
    { property: "og:site_name", content: SITE_NAME },
    { property: "og:type", content: p.type ?? "website" },
    { property: "og:title", content: p.title },
    { property: "og:description", content: description },
    { property: "og:url", content: url },
    { name: "twitter:card", content: p.image ? "summary_large_image" : "summary" },
    { name: "twitter:title", content: p.title },
    { name: "twitter:description", content: description },
  ];
  if (p.image) {
    tags.push({ property: "og:image", content: p.image }, { name: "twitter:image", content: p.image });
  }
  if (p.noindex) tags.push({ name: "robots", content: "noindex, follow" });
  for (const data of p.jsonLd ?? []) tags.push({ "script:ld+json": data });
  return tags;
}

// --- Google structured data (schema.org) -------------------------------------

export function breadcrumbLd(siteUrl: string, items: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: `${siteUrl}${it.path}` })),
  };
}

export type ProductLdInput = {
  siteUrl: string;
  path: string;
  name: string;
  description: string | null;
  images: string[];
  priceMinor: number;
  currency: string;
  inStock: boolean;
  condition: "new" | "used" | "refurbished" | null;
  department: "physical" | "digital" | "service";
  category: string | null;
  storeName: string;
  storePath: string;
  ratingAverage: number | null;
  reviewCount: number;
  sku: string;
};

const CONDITION: Record<string, string> = {
  new: "https://schema.org/NewCondition",
  used: "https://schema.org/UsedCondition",
  refurbished: "https://schema.org/RefurbishedCondition",
};

/** Product (or Service) with its price, so Google can show "ETB 1,200 · In stock · ★ 4.5". */
export function productLd(p: ProductLdInput) {
  const offer = {
    "@type": "Offer",
    url: `${p.siteUrl}${p.path}`,
    price: (p.priceMinor / 100).toFixed(2),
    priceCurrency: p.currency,
    availability: p.inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    ...(p.condition && p.department === "physical" ? { itemCondition: CONDITION[p.condition] } : {}),
    seller: { "@type": "Organization", name: p.storeName, url: `${p.siteUrl}${p.storePath}` },
  };
  const rating =
    p.reviewCount > 0 && p.ratingAverage
      ? { aggregateRating: { "@type": "AggregateRating", ratingValue: p.ratingAverage.toFixed(1), reviewCount: p.reviewCount, bestRating: 5, worstRating: 1 } }
      : {};
  if (p.department === "service") {
    return {
      "@context": "https://schema.org",
      "@type": "Service",
      name: p.name,
      description: cleanText(p.description, 5000) || p.name,
      url: `${p.siteUrl}${p.path}`,
      ...(p.images.length ? { image: p.images } : {}),
      ...(p.category ? { serviceType: p.category } : {}),
      provider: { "@type": "Organization", name: p.storeName, url: `${p.siteUrl}${p.storePath}` },
      areaServed: { "@type": "Country", name: "Ethiopia" },
      offers: offer,
      ...rating,
    };
  }
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.name,
    description: cleanText(p.description, 5000) || p.name,
    url: `${p.siteUrl}${p.path}`,
    sku: p.sku,
    ...(p.images.length ? { image: p.images } : {}),
    ...(p.category ? { category: p.category } : {}),
    brand: { "@type": "Brand", name: p.storeName },
    offers: offer,
    ...rating,
  };
}

export function storeLd(p: {
  siteUrl: string; path: string; name: string; description: string | null; city: string | null;
  logo?: string | null; ratingAverage: number | null; reviewCount: number;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "OnlineStore",
    name: p.name,
    url: `${p.siteUrl}${p.path}`,
    ...(p.description ? { description: cleanText(p.description, 1000) } : {}),
    ...(p.logo ? { logo: p.logo, image: p.logo } : {}),
    ...(p.city ? { address: { "@type": "PostalAddress", addressLocality: p.city, addressCountry: "ET" } } : { address: { "@type": "PostalAddress", addressCountry: "ET" } }),
    ...(p.reviewCount > 0 && p.ratingAverage
      ? { aggregateRating: { "@type": "AggregateRating", ratingValue: p.ratingAverage.toFixed(1), reviewCount: p.reviewCount, bestRating: 5, worstRating: 1 } }
      : {}),
    parentOrganization: { "@type": "Organization", name: SITE_NAME, url: p.siteUrl },
  };
}

/** Home page: the site, its search box in Google, and the organisation. */
export function websiteLd(siteUrl: string) {
  return [
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: SITE_NAME,
      url: siteUrl,
      potentialAction: { "@type": "SearchAction", target: `${siteUrl}/search?q={search_term_string}`, "query-input": "required name=search_term_string" },
    },
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: SITE_NAME,
      url: siteUrl,
      logo: `${siteUrl}/icons/icon-512.png`,
      areaServed: "ET",
    },
  ];
}

// --- Sitemap -----------------------------------------------------------------

export const LISTINGS_PER_SITEMAP = 5000;

export type SitemapEntry = { loc: string; lastmod?: string | null; images?: string[] };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function sitemapXml(entries: SitemapEntry[]) {
  const body = entries
    .map((e) => {
      const lastmod = e.lastmod ? `<lastmod>${new Date(e.lastmod).toISOString()}</lastmod>` : "";
      const imgs = (e.images ?? []).slice(0, 10).map((i) => `<image:image><image:loc>${esc(i)}</image:loc></image:image>`).join("");
      return `<url><loc>${esc(e.loc)}</loc>${lastmod}${imgs}</url>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${body}\n</urlset>\n`;
}

export function sitemapIndexXml(locs: string[]) {
  const body = locs.map((l) => `<sitemap><loc>${esc(l)}</loc></sitemap>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</sitemapindex>\n`;
}

export function robotsTxt(siteUrl: string) {
  return [
    "# Marzeneb — search engines welcome",
    "User-agent: *",
    "Allow: /",
    // Private or endless pages: accounts, carts, checkout, staff, search result variations
    ...["/account", "/admin", "/seller", "/courier", "/cart", "/checkout", "/orders", "/messages", "/notifications",
        "/wishlist", "/pay", "/download", "/disputes", "/help/tickets", "/login", "/signup", "/logout", "/auth/",
        "/set-language", "/webhooks", "/dev/", "/r/", "/api/", "/search"].map((p) => `Disallow: ${p}`),
    "",
    `Sitemap: ${siteUrl}/sitemap.xml`,
    "",
  ].join("\n");
}

// --- IndexNow (Bing, Yandex, Naver, Seznam, Yep) ------------------------------

export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

export function indexNowBody(siteUrl: string, key: string, paths: string[]) {
  const host = new URL(siteUrl).hostname;
  return { host, key, keyLocation: `${siteUrl}/indexnow.txt`, urlList: [...new Set(paths)].slice(0, 10000).map((p) => `${siteUrl}${p}`) };
}

// --- Seller help: SEO score ----------------------------------------------------

export type SeoCheck = { id: string; ok: boolean; points: number; tip: string };

/** 0–100 score with plain tips, shown live while a seller writes a listing. */
export function listingSeoScore(input: { title: string; description: string; keyword?: string; photos?: number; price?: number | null; category?: boolean }) {
  const title = input.title.trim();
  const desc = input.description.trim();
  const kw = (input.keyword ?? "").trim().toLowerCase();
  const words = desc.split(/\s+/).filter(Boolean).length;
  const checks: SeoCheck[] = [
    { id: "title_length", points: 20, ok: title.length >= 20 && title.length <= 70, tip: "Title of 20–70 characters: brand + model + key detail (e.g. “Samsung Galaxy A15 128GB – Black, new”)." },
    { id: "title_words", points: 10, ok: title.split(/\s+/).filter(Boolean).length >= 3 && title !== title.toUpperCase(), tip: "Use at least 3 words and normal capitals (NOT ALL CAPS)." },
    { id: "keyword_title", points: 15, ok: kw.length > 0 && title.toLowerCase().includes(kw), tip: "Put your main keyword (what buyers type) in the title." },
    { id: "keyword_description", points: 10, ok: kw.length > 0 && desc.toLowerCase().includes(kw), tip: "Mention the main keyword once in the description too." },
    { id: "description_length", points: 20, ok: words >= 50, tip: "Write at least 50 words: what it is, size/model, condition, what's included, delivery." },
    { id: "description_start", points: 5, ok: desc.length >= 120, tip: "Make the first 2 sentences a clear summary — Google shows them under your title." },
    ...(input.photos !== undefined ? [{ id: "photos", points: 15, ok: input.photos >= 3, tip: "Add at least 3 clear photos (Google Images sends buyers too)." }] : []),
    ...(input.category !== undefined ? [{ id: "category", points: 5, ok: input.category, tip: "Pick the most exact category." }] : []),
  ];
  const max = checks.reduce((s, c) => s + c.points, 0);
  const got = checks.reduce((s, c) => s + (c.ok ? c.points : 0), 0);
  return { score: Math.round((got / max) * 100), checks };
}

/** Words worth using as keywords, from the seller's own text. */
export function keywordsFromText(text: string, max = 8) {
  const stop = new Set(["the", "and", "for", "with", "this", "that", "from", "your", "you", "our", "are", "all", "very", "new", "used", "best", "good", "sale", "price", "birr", "etb"]);
  const counts = new Map<string, number>();
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 3 || /^\d+$/.test(w) || stop.has(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([w]) => w);
}
