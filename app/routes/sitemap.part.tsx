import type { Route } from "./+types/sitemap.part";
import { LISTINGS_PER_SITEMAP, sitemapXml, type SitemapEntry } from "../modules/seo/seo";
import { getSiteUrl, listingImageUrl, publicClient } from "../modules/seo/seo.server";

// /sitemaps/pages · /sitemaps/categories · /sitemaps/stores · /sitemaps/listings-0, -1, …
// Only what a visitor can see is listed (active stores and listings).
export async function loader({ request, params }: Route.LoaderArgs) {
  const site = getSiteUrl(request);
  const db = publicClient();
  const part = params.part;
  let entries: SitemapEntry[] = [];

  if (part === "pages") {
    entries = ["/", "/d/physical", "/d/digital", "/d/service", "/help", "/privacy", "/terms"].map((p) => ({ loc: `${site}${p}` }));
  } else if (part === "categories") {
    const { data } = await db.from("categories").select("slug").eq("is_active", true).order("sort_order");
    entries = ((data as { slug: string }[] | null) ?? []).map((c) => ({ loc: `${site}/c/${c.slug}` }));
  } else if (part === "stores") {
    const { data } = await db.from("stores").select("slug, updated_at").eq("status", "active").order("created_at").limit(50000);
    entries = ((data as { slug: string; updated_at: string }[] | null) ?? []).map((s) => ({ loc: `${site}/store/${s.slug}`, lastmod: s.updated_at }));
  } else {
    const m = /^listings-(\d{1,4})$/.exec(part);
    if (!m) throw new Response("Not found", { status: 404 });
    const from = Number(m[1]) * LISTINGS_PER_SITEMAP;
    const { data } = await db
      .from("listings")
      .select("slug, updated_at, stores!inner(slug, status), listing_images(path, position)")
      .eq("status", "active")
      .eq("stores.status", "active")
      .order("created_at")
      .order("position", { referencedTable: "listing_images" })
      .limit(3, { referencedTable: "listing_images" })
      .range(from, from + LISTINGS_PER_SITEMAP - 1);
    type Row = { slug: string; updated_at: string; stores: { slug: string }; listing_images: { path: string }[] };
    entries = ((data as unknown as Row[] | null) ?? []).map((l) => ({
      loc: `${site}/store/${l.stores.slug}/${l.slug}`,
      lastmod: l.updated_at,
      images: l.listing_images.map((i) => listingImageUrl(i.path)),
    }));
  }
  return new Response(sitemapXml(entries), { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
