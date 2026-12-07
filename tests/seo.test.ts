import { describe, expect, it } from "vitest";
import {
  breadcrumbLd, cleanText, indexNowBody, keywordsFromText, listingSeoScore, productLd, robotsTxt, seoMeta, siteUrlFrom, sitemapIndexXml, sitemapXml, storeLd, websiteLd,
} from "../app/modules/seo/seo";

const SITE = "https://marzeneb.com";

describe("page tags", () => {
  it("title, description, canonical, share previews and structured data", () => {
    const tags = seoMeta({ siteUrl: SITE, path: "/store/abc", title: "Abc Store", description: "Phones\nand  laptops", image: "https://img/x.webp", jsonLd: [{ a: 1 }] });
    expect(tags).toContainEqual({ tagName: "link", rel: "canonical", href: `${SITE}/store/abc` });
    expect(tags).toContainEqual({ name: "description", content: "Phones and laptops" });
    expect(tags).toContainEqual({ property: "og:image", content: "https://img/x.webp" });
    expect(tags).toContainEqual({ "script:ld+json": { a: 1 } });
    expect(tags.some((t) => "name" in t && t.name === "robots")).toBe(false);
    expect(seoMeta({ siteUrl: SITE, path: "/", title: "x", description: "", noindex: true })).toContainEqual({ name: "robots", content: "noindex, follow" });
  });
  it("descriptions are cut at a word, not mid-word", () => {
    const d = cleanText("word ".repeat(60), 155);
    expect(d.length).toBeLessThanOrEqual(155);
    expect(d.endsWith("word…")).toBe(true);
  });
  it("reads the site address from the root loader", () => {
    expect(siteUrlFrom([{ id: "root", loaderData: { siteUrl: SITE } }, { id: "routes/x" }])).toBe(SITE);
    expect(siteUrlFrom([{ id: "root", data: { siteUrl: SITE } }])).toBe(SITE);
    expect(siteUrlFrom([])).toBe("");
  });
});

describe("Google rich results", () => {
  const base = {
    siteUrl: SITE, path: "/store/s/phone", name: "Samsung A15", description: "Good phone", images: ["https://img/1"], priceMinor: 1250050,
    currency: "ETB", inStock: true, condition: "new" as const, department: "physical" as const, category: "Phones", storeName: "S",
    storePath: "/store/s", ratingAverage: 4.5, reviewCount: 3, sku: "id1",
  };
  it("product with price, stock, condition and rating", () => {
    const p = productLd(base) as Record<string, any>;
    expect(p["@type"]).toBe("Product");
    expect(p.offers).toMatchObject({ price: "12500.50", priceCurrency: "ETB", availability: "https://schema.org/InStock", itemCondition: "https://schema.org/NewCondition" });
    expect(p.aggregateRating).toMatchObject({ ratingValue: "4.5", reviewCount: 3 });
    const none = productLd({ ...base, reviewCount: 0, inStock: false }) as Record<string, any>;
    expect(none.aggregateRating).toBeUndefined();
    expect(none.offers.availability).toBe("https://schema.org/OutOfStock");
  });
  it("services, stores, breadcrumbs and the site search box", () => {
    expect((productLd({ ...base, department: "service" }) as Record<string, any>)["@type"]).toBe("Service");
    expect(storeLd({ siteUrl: SITE, path: "/store/s", name: "S", description: null, city: "Adama", ratingAverage: null, reviewCount: 0 })).toMatchObject({ "@type": "OnlineStore", address: { addressLocality: "Adama", addressCountry: "ET" } });
    expect(breadcrumbLd(SITE, [{ name: "Home", path: "/" }, { name: "Phones", path: "/c/phones" }]).itemListElement[1]).toEqual({ "@type": "ListItem", position: 2, name: "Phones", item: `${SITE}/c/phones` });
    expect(JSON.stringify(websiteLd(SITE))).toContain(`${SITE}/search?q={search_term_string}`);
  });
});

describe("sitemaps, robots, IndexNow", () => {
  it("escapes addresses and lists images", () => {
    const xml = sitemapXml([{ loc: `${SITE}/store/a&b`, lastmod: "2026-12-01T00:00:00Z", images: ["https://img/1"] }]);
    expect(xml).toContain("<loc>https://marzeneb.com/store/a&amp;b</loc>");
    expect(xml).toContain("<lastmod>2026-12-01T00:00:00.000Z</lastmod>");
    expect(xml).toContain("<image:loc>https://img/1</image:loc>");
    expect(sitemapIndexXml([`${SITE}/sitemaps/pages`])).toContain("<sitemapindex");
  });
  it("robots hides private pages and points to the sitemap", () => {
    const r = robotsTxt(SITE);
    expect(r).toContain("Disallow: /checkout");
    expect(r).toContain("Disallow: /admin");
    expect(r).toContain(`Sitemap: ${SITE}/sitemap.xml`);
    expect(r).not.toContain("Disallow: /store");
  });
  it("IndexNow message", () => {
    expect(indexNowBody(SITE, "abc12345", ["/store/a", "/store/a"])).toEqual({
      host: "marzeneb.com", key: "abc12345", keyLocation: `${SITE}/indexnow.txt`, urlList: [`${SITE}/store/a`],
    });
  });
});

describe("seller SEO score", () => {
  it("rewards a clear title, keyword, long description and photos", () => {
    const weak = listingSeoScore({ title: "PHONE", description: "good", keyword: "", photos: 0, category: false });
    const strong = listingSeoScore({
      title: "Samsung Galaxy A15 128GB – Black, new", description: `Samsung Galaxy A15 128GB in black. ${"Brand new in the box with charger and one year warranty. ".repeat(6)}`,
      keyword: "samsung galaxy a15", photos: 4, category: true,
    });
    expect(weak.score).toBeLessThan(20);
    expect(strong.score).toBe(100);
    expect(keywordsFromText("Samsung phone Samsung charger for sale")).toEqual(["samsung", "phone", "charger"]);
  });
});
