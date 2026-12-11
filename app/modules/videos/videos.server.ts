// Store videos (server-only).
import type { SupabaseClient } from "@supabase/supabase-js";
import { findListings, type ListingCard } from "../catalog/listings.server";
import { profileImageUrl } from "../profiles/photos.server";
import { parseVideoUrl, thumbnailFor, type Platform } from "./videos";
import { sortLinks, type SocialLink } from "../stores/social";

export type VideoItem = {
  id: string; platform: Platform; ref: string; vertical: boolean; title: string; caption: string | null;
  thumbnail: string | null; views: number; likes: number; createdAt: string; liked: boolean;
  store: { id: string; name: string; slug: string; logoUrl: string | null; verified: boolean; social: SocialLink[]; followers: number; following: boolean };
  comments: number; shares: number;
  items: { id: string; card: ListingCard }[];
  /** Made by an affiliate marketer (approved by the store), else null. */
  affiliate: { handle: string; name: string } | null;
  /** Uploaded videos: Cloudflare Stream address (customer-….cloudflarestream.com). */
  streamHost: string | null;
};

type FeedRow = {
  id: string; platform: Platform; video_ref: string; vertical: boolean; title: string; caption: string | null; thumbnail_url: string | null;
  views: number; likes: number; created_at: string; store_name: string; store_slug_out: string; store_logo: string | null;
  store_verified: boolean; listing_ids: string[]; store_id: string; comments: number; shares: number; store_followers: number; following: boolean;
  affiliate_handle_out?: string | null; affiliate_name?: string | null; stream_host?: string | null;
};

export async function getVideos(
  supabase: SupabaseClient,
  q: { limit?: number; skip?: number; storeSlug?: string; listingId?: string; newest?: boolean; only?: string; userId?: string | null; affiliate?: string } = {},
): Promise<VideoItem[]> {
  const { data, error } = await supabase.rpc("video_feed", {
    how_many: q.limit ?? 10, skip: q.skip ?? 0, store_slug: q.storeSlug ?? null, listing: q.listingId ?? null, newest: q.newest ?? false, only_id: q.only ?? null,
    // only sent when needed, so videos keep working before migration 0045
    ...(q.affiliate ? { affiliate_handle: q.affiliate } : {}),
  });
  if (error) return []; // before migration 0037
  const rows = (data as FeedRow[] | null) ?? [];
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.flatMap((r) => r.listing_ids ?? []))];
  const [cards, likes] = await Promise.all([
    ids.length ? findListings(supabase, { ids, limit: ids.length }) : Promise.resolve([]),
    q.userId
      ? supabase.from("store_video_likes").select("video_id").eq("user_id", q.userId).in("video_id", rows.map((r) => r.id))
      : Promise.resolve({ data: [] }),
  ]);
  const byId = new Map<string, ListingCard>();
  for (const c of cards) {
    const id = c.kind === "product" ? c.product.id : c.service.id;
    if (id) byId.set(id, c);
  }
  // Each store's social links (for the icons next to the store name)
  const slugs = [...new Set(rows.map((r) => r.store_slug_out))];
  const { data: storeLinks } = await supabase.from("stores").select("slug, store_social_links(network, handle)").in("slug", slugs);
  const socialBySlug = new Map(((storeLinks as { slug: string; store_social_links: { network: string; handle: string }[] | null }[] | null) ?? [])
    .map((s) => [s.slug, sortLinks(s.store_social_links ?? [])]));
  const liked = new Set(((likes.data as { video_id: string }[] | null) ?? []).map((l) => l.video_id));
  return rows.map((r) => ({
    id: r.id, platform: r.platform, ref: r.video_ref, vertical: r.vertical, title: r.title, caption: r.caption,
    thumbnail: thumbnailFor(r.platform, r.video_ref, r.thumbnail_url),
    views: Number(r.views), likes: Number(r.likes), createdAt: r.created_at, liked: liked.has(r.id),
    store: { id: r.store_id, name: r.store_name, slug: r.store_slug_out, logoUrl: profileImageUrl(r.store_logo), verified: r.store_verified, social: socialBySlug.get(r.store_slug_out) ?? [], followers: Number(r.store_followers ?? 0), following: !!r.following },
    comments: Number(r.comments ?? 0), shares: Number(r.shares ?? 0),
    items: (r.listing_ids ?? []).flatMap((id) => (byId.get(id) ? [{ id, card: byId.get(id)! }] : [])),
    affiliate: r.affiliate_handle_out ? { handle: r.affiliate_handle_out, name: r.affiliate_name ?? r.affiliate_handle_out } : null,
    streamHost: r.stream_host ?? null,
  }));
}

const okThumb = (u: unknown) =>
  typeof u === "string" && /^https:\/\/[a-z0-9.-]+\.(tiktokcdn(-us|-eu)?\.com|ytimg\.com)\/\S{1,480}$/i.test(u) ? u : null;

/** Turns a pasted link into a video id (opens short TikTok links) and reads its title and picture. */
export async function inspectVideoLink(
  link: string,
  fetcher: typeof fetch = fetch,
): Promise<{ platform: Platform; ref: string; vertical: boolean; title: string | null; thumbnail: string | null } | null> {
  let parsed = parseVideoUrl(link);
  if (parsed?.platform === "short") {
    try {
      const res = await fetcher(parsed.url, { redirect: "manual", signal: AbortSignal.timeout(5000) });
      const next = res.headers.get("location");
      parsed = next ? parseVideoUrl(next) : null;
    } catch {
      parsed = null;
    }
  }
  if (!parsed || parsed.platform === "short") return null;
  // Facebook and Snapchat don't give titles or pictures without an app key: the seller types the title
  if (parsed.platform === "facebook" || parsed.platform === "snapchat") return { ...parsed, title: null, thumbnail: null };

  const page = parsed.platform === "youtube" ? `https://www.youtube.com/watch?v=${parsed.ref}` : `https://www.tiktok.com/@marzeneb/video/${parsed.ref}`;
  const oembed = parsed.platform === "youtube"
    ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(page)}`
    : `https://www.tiktok.com/oembed?url=${encodeURIComponent(page)}`;
  let title: string | null = null;
  let thumbnail: string | null = null;
  try {
    const res = await fetcher(oembed, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const j = (await res.json()) as { title?: unknown; thumbnail_url?: unknown };
      title = typeof j.title === "string" ? j.title.trim().slice(0, 150) || null : null;
      thumbnail = parsed.platform === "tiktok" ? okThumb(j.thumbnail_url) : null;
    }
  } catch {
    // The video still works without the title and picture
  }
  return { platform: parsed.platform, ref: parsed.ref, vertical: parsed.vertical, title, thumbnail };
}
