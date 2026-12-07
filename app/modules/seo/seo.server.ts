// SEO settings from Cloudflare (all optional, none secret):
//   SITE_URL                  your main address, e.g. https://marzeneb.com
//   GOOGLE_SITE_VERIFICATION  the code from Google Search Console (HTML tag method)
//   BING_SITE_VERIFICATION    the code from Bing Webmaster Tools (meta tag method)
//   INDEXNOW_KEY              32 letters/digits — lets us tell Bing, Yandex, Naver,
//                             Seznam and Yep about new or changed pages at once
import { env } from "cloudflare:workers";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "../../lib/supabase.server";
import { INDEXNOW_ENDPOINT, indexNowBody } from "./seo";

type SeoEnv = { SITE_URL?: string; GOOGLE_SITE_VERIFICATION?: string; BING_SITE_VERIFICATION?: string; INDEXNOW_KEY?: string };
const e = () => env as unknown as SeoEnv;
const clean = (v?: string) => (v && v.trim() ? v.trim() : undefined);

/** Main address without a trailing slash. Falls back to the address being visited. */
export function getSiteUrl(request: Request) {
  const configured = clean(e().SITE_URL);
  if (configured && /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(configured.replace(/\/+$/, ""))) return configured.replace(/\/+$/, "");
  return new URL(request.url).origin;
}

export function isSiteUrlConfigured() {
  return Boolean(clean(e().SITE_URL));
}

export function getVerification() {
  const ok = (v?: string) => (v && /^[A-Za-z0-9_-]{6,100}$/.test(v) ? v : null);
  return { google: ok(clean(e().GOOGLE_SITE_VERIFICATION)), bing: ok(clean(e().BING_SITE_VERIFICATION)) };
}

export function getIndexNowKey() {
  const k = clean(e().INDEXNOW_KEY);
  return k && /^[A-Za-z0-9-]{8,128}$/.test(k) ? k : null;
}

/** Visitor-level client (sitemaps list only what anyone may see). */
export function publicClient() {
  const { url, publishableKey } = getSupabaseConfig();
  return createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function listingImageUrl(path: string) {
  return `${getSupabaseConfig().url}/storage/v1/object/public/listing-images/${path}`;
}

/**
 * Tell IndexNow search engines (Bing, Yandex, Naver, Seznam, Yep) that pages
 * changed. Best effort: never blocks or breaks the seller's save.
 * Docs: https://www.indexnow.org/documentation
 */
export async function pingIndexNow(request: Request, paths: string[], f: typeof fetch = fetch): Promise<number | null> {
  const key = getIndexNowKey();
  const site = getSiteUrl(request);
  const host = new URL(site).hostname;
  // Nothing to tell for local test addresses
  if (!key || paths.length === 0 || host === "localhost" || host.endsWith(".localhost") || /^(127\.|10\.|192\.168\.|\[)/.test(host)) return null;
  try {
    const res = await f(INDEXNOW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(indexNowBody(site, key, paths)),
      signal: AbortSignal.timeout(4000),
    });
    return res.status;
  } catch (err) {
    console.error("IndexNow ping failed", err);
    return null;
  }
}

/** Ping a listing (and its store) after a seller saves it. Looks up the slugs itself. */
export async function pingListing(request: Request, supabase: SupabaseClient, listingId: string) {
  if (!getIndexNowKey()) return;
  const { data } = await supabase.from("listings").select("slug, status, stores(slug)").eq("id", listingId).maybeSingle();
  const storeSlug = (data?.stores as unknown as { slug: string } | null)?.slug;
  if (!data || !storeSlug) return;
  // Removed or paused pages are pinged too, so search engines drop them sooner
  await pingIndexNow(request, [`/store/${storeSlug}/${data.slug}`, `/store/${storeSlug}`]);
}
