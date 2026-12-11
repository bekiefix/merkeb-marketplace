// Social feed: reading posts and saving their photos (server-only).
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "../../lib/supabase.server";
import { publicImageUrl } from "../catalog/images.server";
import { profileImageUrl } from "../profiles/photos.server";
import { POST_MAX_PHOTOS, POSTS_PER_PAGE, type FeedPost, type PostComment } from "./posts";

export const POST_BUCKET = "post-images";
const TYPES: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };
const MAX_BYTES = 2 * 1024 * 1024;

export function postImageUrl(path: string) {
  return `${getSupabaseConfig().url}/storage/v1/object/public/${POST_BUCKET}/${path}`;
}

type FeedRow = {
  id: string; body: string; image_paths: string[]; status: string; hidden_reason: string | null; likes: number | string; comments: number | string;
  created_at: string; author_id: string; author_name: string; author_avatar: string | null; author_store_slug: string | null;
  author_store_name: string | null; author_verified: boolean; liked: boolean; listing_id: string | null; listing_title: string | null;
  listing_price_minor: number | string | null; listing_currency: string | null; listing_store_slug: string | null; listing_slug: string | null;
  listing_thumb: string | null;
};

export function toFeedPost(r: FeedRow): FeedPost {
  return {
    id: r.id,
    body: r.body,
    photos: (r.image_paths ?? []).map(postImageUrl),
    hidden: r.status !== "active",
    hiddenReason: r.hidden_reason,
    likes: Number(r.likes),
    comments: Number(r.comments),
    liked: !!r.liked,
    createdAt: r.created_at,
    author: {
      id: r.author_id, name: r.author_name, avatarUrl: profileImageUrl(r.author_avatar),
      storeSlug: r.author_store_slug, storeName: r.author_store_name, verified: !!r.author_verified,
    },
    listing: r.listing_id && r.listing_title && r.listing_store_slug && r.listing_slug
      ? {
          id: r.listing_id, title: r.listing_title, priceMinor: Number(r.listing_price_minor ?? 0), currency: r.listing_currency ?? "ETB",
          href: `/store/${r.listing_store_slug}/${r.listing_slug}`, thumbUrl: r.listing_thumb ? publicImageUrl(r.listing_thumb) : null,
        }
      : null,
  };
}

export async function getFeed(supabase: SupabaseClient, opts: { page?: number; author?: string; id?: string } = {}) {
  const page = Math.max(0, Math.min(opts.page ?? 0, 200));
  const { data, error } = await supabase.rpc("post_feed", {
    how_many: opts.id ? 1 : POSTS_PER_PAGE + 1, // one extra tells us if there's a next page
    skip: opts.id ? 0 : page * POSTS_PER_PAGE,
    only_author: opts.author ?? null,
    only_id: opts.id ?? null,
  });
  const rows = ((data as FeedRow[] | null) ?? []).map(toFeedPost);
  return { posts: rows.slice(0, POSTS_PER_PAGE), hasMore: rows.length > POSTS_PER_PAGE, error: error?.message ?? null };
}

export async function getComments(supabase: SupabaseClient, postId: string): Promise<PostComment[]> {
  const { data } = await supabase.rpc("post_comment_list", { target: postId, how_many: 100, skip: 0 });
  return ((data as { id: string; body: string; created_at: string; author_id: string; author_name: string; author_avatar: string | null }[] | null) ?? []).map((c) => ({
    id: c.id, body: c.body, createdAt: c.created_at,
    author: { id: c.author_id, name: c.author_name, avatarUrl: profileImageUrl(c.author_avatar) },
  }));
}

/** Files from the form → saved into {me}/. Returns the paths, or an error phrase key. */
export async function uploadPostPhotos(supabase: SupabaseClient, userId: string, values: FormDataEntryValue[]) {
  const files = values.filter((v): v is File => typeof v === "object" && v !== null && "arrayBuffer" in v && (v as File).size > 0);
  if (files.length > POST_MAX_PHOTOS) return { paths: [] as string[], error: "feed.err_photos" as const };
  if (files.some((f) => !TYPES[f.type] || f.size > MAX_BYTES)) return { paths: [], error: "feed.err_photo_type" as const };
  const paths: string[] = [];
  for (const f of files) {
    const path = `${userId}/${crypto.randomUUID()}.${TYPES[f.type]}`;
    const { error } = await supabase.storage.from(POST_BUCKET).upload(path, f, { upsert: false, cacheControl: "31536000", contentType: f.type });
    if (error) {
      await removePostFiles(supabase, paths);
      return { paths: [], error: "feed.err_upload" as const };
    }
    paths.push(path);
  }
  return { paths, error: null };
}

export async function removePostFiles(supabase: SupabaseClient, paths: (string | null | undefined)[]) {
  const list = paths.filter((p): p is string => typeof p === "string" && p.length > 0);
  if (list.length) await supabase.storage.from(POST_BUCKET).remove(list);
}
