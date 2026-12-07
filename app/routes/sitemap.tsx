import type { Route } from "./+types/sitemap";
import { LISTINGS_PER_SITEMAP, sitemapIndexXml } from "../modules/seo/seo";
import { getSiteUrl, publicClient } from "../modules/seo/seo.server";

// /sitemap.xml — the list of sitemaps (pages, categories, stores, listings)
export async function loader({ request }: Route.LoaderArgs) {
  const site = getSiteUrl(request);
  const { count } = await publicClient()
    .from("listings")
    .select("id, stores!inner(status)", { count: "exact", head: true })
    .eq("status", "active")
    .eq("stores.status", "active");
  const listingParts = Math.max(1, Math.ceil((count ?? 0) / LISTINGS_PER_SITEMAP));
  const locs = [
    `${site}/sitemaps/pages`,
    `${site}/sitemaps/categories`,
    `${site}/sitemaps/stores`,
    ...Array.from({ length: listingParts }, (_, i) => `${site}/sitemaps/listings-${i}`),
  ];
  return new Response(sitemapIndexXml(locs), { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
