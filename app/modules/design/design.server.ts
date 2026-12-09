// Site design, slideshow and "popular" lists (server-only).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "../../lib/supabase.server";
import { profileImageUrl } from "../profiles/photos.server";
import { findListings, type ListingCard } from "../catalog/listings.server";
import { cleanWatch, DEFAULT_THEME, DEFAULT_WATCH, themeCss, type SiteDesign, type WatchLayout } from "./design";

export const SITE_BUCKET = "site-images";

export function siteImageUrl(path: string | null | undefined) {
  return path ? `${getSupabaseConfig().url}/storage/v1/object/public/${SITE_BUCKET}/${path}` : null;
}

function anonClient() {
  const { url, publishableKey } = getSupabaseConfig();
  return createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export type MenuCategory = { slug: string; name: string; department: string };
export type PublicDesign = {
  css: string;
  brand: string;
  font: string;
  logoUrl: string | null;
  announcement: SiteDesign["announcement"];
  menu: SiteDesign["menu"];
  footer: SiteDesign["footer"];
  categories: MenuCategory[];
  watch: WatchLayout;
  /** Designer's switch for "Continue with Facebook" (Supabase must also have Facebook on). */
  facebookLogin: boolean;
};

const FALLBACK: PublicDesign = {
  css: "", brand: DEFAULT_THEME.brand, font: "inter", logoUrl: null, announcement: { enabled: false, href: null, text: {} }, menu: [], footer: [], categories: [], watch: DEFAULT_WATCH, facebookLogin: true,
};

let cached: { value: PublicDesign; at: number } | null = null;

/** Read by the root loader for every page (cached one minute per server). */
export async function getPublicDesign(): Promise<PublicDesign> {
  if (cached && Date.now() - cached.at < 60_000) return cached.value;
  try {
    const client = anonClient();
    const [{ data: d }, { data: cats }] = await Promise.all([
      client.from("site_design").select("*").maybeSingle(),
      client.from("categories").select("slug, name, department, sort_order").is("parent_id", null).order("department").order("sort_order"),
    ]);
    const design = d as (Pick<SiteDesign, "theme" | "logo_path" | "announcement" | "menu" | "footer"> & { watch?: unknown; facebook_login?: boolean }) | null;
    const value: PublicDesign = design
      ? {
          css: themeCss(design.theme),
          brand: design.theme?.brand ?? DEFAULT_THEME.brand,
          font: design.theme?.font ?? "inter",
          logoUrl: siteImageUrl(design.logo_path),
          announcement: design.announcement,
          menu: design.menu ?? [],
          footer: design.footer ?? [],
          categories: ((cats as MenuCategory[] | null) ?? []).map((c) => ({ slug: c.slug, name: c.name, department: c.department })),
          watch: cleanWatch(design.watch),
          facebookLogin: design.facebook_login !== false,
        }
      : FALLBACK;
    cached = { value, at: Date.now() };
    return value;
  } catch {
    // The design tables may not exist yet (migration 0036 not run): use the built-in look
    cached = { value: FALLBACK, at: Date.now() };
    return FALLBACK;
  }
}

/** After a Designer saves, show the change right away on this server. */
export function forgetDesignCache() {
  cached = null;
}

export async function getHomeSections(supabase: SupabaseClient): Promise<SiteDesign["home"]> {
  const { data } = await supabase.from("site_design").select("home").maybeSingle();
  return ((data as { home?: SiteDesign["home"] } | null)?.home) ?? [
    { type: "slideshow" },
    { type: "row", source: "new", title: { en: "New arrivals" } },
    { type: "row", source: "popular", title: { en: "Popular right now" } },
    { type: "row", source: "services", title: { en: "Top services" } },
  ];
}

/** Picture slides: designer slides first, then paid banners (marked "Sponsored"). */
export type PictureSlide = { id: string; imageUrl: string; href: string | null; alt: Record<string, string>; sponsored: string | null };

export async function getPictureSlides(supabase: SupabaseClient): Promise<PictureSlide[]> {
  const [{ data: slides }, { data: banners }] = await Promise.all([
    supabase.from("home_slides").select("id, image_path, link, alt, sort").order("sort").limit(10),
    supabase.rpc("live_banners"),
  ]);
  const own = ((slides as { id: string; image_path: string; link: string | null; alt: Record<string, string> }[] | null) ?? []).map((s) => ({
    id: s.id, imageUrl: siteImageUrl(s.image_path) as string, href: s.link, alt: s.alt ?? {}, sponsored: null,
  }));
  const paid = ((banners as { id: string; image_path: string; link_path: string; store_name: string }[] | null) ?? []).map((b) => ({
    id: b.id, imageUrl: profileImageUrl(b.image_path) as string, href: b.link_path, alt: { en: b.store_name }, sponsored: b.store_name,
  }));
  return [...own, ...paid].filter((s) => s.imageUrl);
}

/** Popular listings (sales, views and reviews in the last 30 days), as cards, in ranking order. */
export async function getPopular(
  supabase: SupabaseClient,
  q: { department?: string; categoryIds?: number[]; limit?: number } = {},
): Promise<ListingCard[]> {
  const { data } = await supabase.rpc("popular_listing_ids", {
    dept: q.department ?? null,
    category_ids: q.categoryIds?.length ? q.categoryIds : null,
    how_many: q.limit ?? 12,
  });
  const ids = ((data as string[] | { popular_listing_ids: string }[] | null) ?? []).map((r) => (typeof r === "string" ? r : r.popular_listing_ids));
  if (ids.length === 0) return [];
  return findListings(supabase, { ids, limit: ids.length });
}

/** Cards for one home-page row. */
export async function getRow(supabase: SupabaseClient, source: string): Promise<ListingCard[]> {
  switch (source) {
    case "new": return findListings(supabase, { departments: ["physical", "digital"], limit: 16 });
    case "popular": return getPopular(supabase, { limit: 16 });
    case "services": return getPopular(supabase, { department: "service", limit: 12 }).then(async (p) => p.length ? p : findListings(supabase, { departments: ["service"], limit: 12 }));
    case "digital": return findListings(supabase, { departments: ["digital"], limit: 16 });
    case "physical": return findListings(supabase, { departments: ["physical"], limit: 16 });
    case "deals": return findListings(supabase, { deals: true, limit: 16 });
    default: {
      const slug = source.startsWith("category:") ? source.slice(9) : null;
      if (!slug) return [];
      const { data: cat } = await supabase.from("categories").select("id").eq("slug", slug).maybeSingle();
      if (!cat) return [];
      const { data: kids } = await supabase.from("categories").select("id").eq("parent_id", cat.id);
      const ids = [cat.id as number, ...((kids as { id: number }[] | null) ?? []).map((k) => k.id)];
      const popular = await getPopular(supabase, { categoryIds: ids, limit: 16 });
      return popular.length ? popular : findListings(supabase, { categoryIds: ids, limit: 16 });
    }
  }
}

const SITE_TYPES: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };

/** Saves a logo or slide picture into site-images/{folder}/ (Designer only — the database checks). */
export async function uploadSiteImage(supabase: SupabaseClient, value: FormDataEntryValue | null, folder: "logo" | "slides") {
  const f = value && typeof value === "object" && "arrayBuffer" in value && value.size > 0 ? (value as File) : null;
  if (!f) return { path: null as string | null, error: "Choose a picture first." };
  const max = folder === "logo" ? 512 * 1024 : 2 * 1024 * 1024;
  if (!SITE_TYPES[f.type] || f.size > max) {
    return { path: null, error: `Use a JPG, PNG or WebP picture under ${folder === "logo" ? "500 KB" : "2 MB"}.` };
  }
  const path = `${folder}/${crypto.randomUUID()}.${SITE_TYPES[f.type]}`;
  const { error } = await supabase.storage.from(SITE_BUCKET).upload(path, f, { upsert: false, cacheControl: "31536000", contentType: f.type });
  return error ? { path: null, error: "Upload failed. Please try again." } : { path, error: null };
}

export async function removeSiteImages(supabase: SupabaseClient, paths: (string | null | undefined)[]) {
  const list = paths.filter((p): p is string => typeof p === "string" && p.length > 0);
  if (list.length) await supabase.storage.from(SITE_BUCKET).remove(list);
}

export function designErrorText(message: string) {
  if (message.includes("REASON_REQUIRED")) return "Write what you changed (at least 5 characters). It is saved in the history.";
  if (message.includes("INVALID_DESIGN")) return "Some values are not allowed (colours must be like #0f4c4a; at most 12 menu links, 5 footer columns, 15 home sections).";
  if (message.includes("INVALID_SLIDE") || message.includes("INVALID_DATES")) return "Check the slide: links start with “/” or “https://”, and the end date is after the start date.";
  if (message.includes("NOT_ALLOWED")) return "Your role can't do this.";
  if (message.includes("VERSION_NOT_FOUND") || message.includes("NOT_FOUND")) return "Not found — it may have been deleted.";
  // A database step (migration) hasn't been run in Supabase yet
  if (/could not find the function|schema cache|does not exist|PGRST202/i.test(message)) {
    const step = /designer_save_watch|watch/.test(message) ? "0039_watch_layout.sql" : "the newest migration";
    return `The database is missing a step: open Supabase → SQL Editor and run ${step}, then try again.`;
  }
  console.error("[design] save failed:", message);
  return `Something went wrong (${message.slice(0, 120)}). Please try again.`;
}
