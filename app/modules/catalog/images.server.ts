// Listing photos: storage uploads and records (server-only).
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "../../lib/supabase.server";

export const BUCKET = "listing-images";
export const MAX_PHOTOS = 6;
const ALLOWED_TYPES: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };
const MAX_LARGE_BYTES = 2 * 1024 * 1024;
const MAX_THUMB_BYTES = 400 * 1024;

/** Public web address of a photo file. */
export function publicImageUrl(path: string) {
  return `${getSupabaseConfig().url}/storage/v1/object/public/${BUCKET}/${path}`;
}

export type ListingImage = { id: string; url: string; thumbUrl: string; width: number | null; height: number | null };

export async function getListingImages(supabase: SupabaseClient, listingId: string): Promise<ListingImage[]> {
  const { data } = await supabase
    .from("listing_images")
    .select("id, path, thumb_path, width, height")
    .eq("listing_id", listingId)
    .order("position")
    .order("created_at");
  return (data ?? []).map((r) => ({
    id: r.id as string,
    url: publicImageUrl(r.path as string),
    thumbUrl: publicImageUrl(r.thumb_path as string),
    width: r.width as number | null,
    height: r.height as number | null,
  }));
}

function asFile(value: FormDataEntryValue | null): File | null {
  return value && typeof value === "object" && "arrayBuffer" in value ? (value as File) : null;
}

/** Upload photo pairs (large + thumbnail) sent by the photo uploader. */
export async function uploadListingPhotos(
  supabase: SupabaseClient,
  { storeId, listingId, form }: { storeId: string; listingId: string; form: FormData },
): Promise<{ added: number; error?: string }> {
  const larges = form.getAll("large").map(asFile);
  const thumbs = form.getAll("thumb").map(asFile);
  const widths = form.getAll("width").map(Number);
  const heights = form.getAll("height").map(Number);

  if (larges.length === 0 || larges.length !== thumbs.length) return { added: 0, error: "No photos received." };

  const { count } = await supabase
    .from("listing_images")
    .select("id", { count: "exact", head: true })
    .eq("listing_id", listingId);
  if ((count ?? 0) + larges.length > MAX_PHOTOS) {
    return { added: 0, error: `A listing can have at most ${MAX_PHOTOS} photos.` };
  }

  const { data: last } = await supabase
    .from("listing_images")
    .select("position")
    .eq("listing_id", listingId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  let position = ((last?.position as number | undefined) ?? -1) + 1;

  let added = 0;
  for (let i = 0; i < larges.length; i++) {
    const large = larges[i];
    const thumb = thumbs[i];
    if (!large || !thumb) continue;
    const ext = ALLOWED_TYPES[large.type];
    const thumbExt = ALLOWED_TYPES[thumb.type];
    if (!ext || !thumbExt) return { added, error: "Only JPG, PNG or WebP photos are allowed." };
    if (large.size > MAX_LARGE_BYTES || thumb.size > MAX_THUMB_BYTES) {
      return { added, error: "A photo is too large even after shrinking. Try a different photo." };
    }

    const id = crypto.randomUUID();
    const folder = `${storeId}/${listingId}`;
    const path = `${folder}/${id}.${ext}`;
    const thumbPath = `${folder}/${id}_thumb.${thumbExt}`;
    const options = { upsert: false, cacheControl: "31536000" }; // file names never change → cache for a year

    const up1 = await supabase.storage.from(BUCKET).upload(path, large, { ...options, contentType: large.type });
    if (up1.error) return { added, error: "Upload failed. Please check your connection and try again." };
    const up2 = await supabase.storage.from(BUCKET).upload(thumbPath, thumb, { ...options, contentType: thumb.type });
    if (up2.error) {
      await supabase.storage.from(BUCKET).remove([path]);
      return { added, error: "Upload failed. Please check your connection and try again." };
    }

    const w = Number.isInteger(widths[i]) && widths[i] > 0 && widths[i] <= 4000 ? widths[i] : null;
    const h = Number.isInteger(heights[i]) && heights[i] > 0 && heights[i] <= 4000 ? heights[i] : null;
    const { error } = await supabase.from("listing_images").insert({
      listing_id: listingId,
      store_id: storeId,
      path,
      thumb_path: thumbPath,
      width: w,
      height: h,
      position: position++,
    });
    if (error) {
      // Keep storage tidy if the record couldn't be saved.
      await supabase.storage.from(BUCKET).remove([path, thumbPath]);
      return { added, error: /at most/i.test(error.message) ? `A listing can have at most ${MAX_PHOTOS} photos.` : "Couldn't save the photo." };
    }
    added++;
  }
  return { added };
}

export async function deleteListingPhoto(supabase: SupabaseClient, listingId: string, imageId: string) {
  const { data: row } = await supabase
    .from("listing_images")
    .select("id, path, thumb_path")
    .eq("id", imageId)
    .eq("listing_id", listingId)
    .maybeSingle();
  if (!row) return false;
  const { error } = await supabase.from("listing_images").delete().eq("id", imageId);
  if (error) return false;
  await supabase.storage.from(BUCKET).remove([row.path as string, row.thumb_path as string]);
  return true;
}

/** Moves a photo to the front (the cover shown on cards). */
export async function makeCoverPhoto(supabase: SupabaseClient, listingId: string, imageId: string) {
  const { data: first } = await supabase
    .from("listing_images")
    .select("position")
    .eq("listing_id", listingId)
    .order("position")
    .limit(1)
    .maybeSingle();
  const newPosition = ((first?.position as number | undefined) ?? 0) - 1;
  const { error } = await supabase
    .from("listing_images")
    .update({ position: newPosition })
    .eq("id", imageId)
    .eq("listing_id", listingId);
  return !error;
}
