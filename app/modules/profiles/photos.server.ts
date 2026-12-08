// Profile photos, covers and store logos (bucket "profile-images").
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "../../lib/supabase.server";

export const PROFILE_BUCKET = "profile-images";
const TYPES: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };
const MAX_BYTES = 2 * 1024 * 1024;

export function profileImageUrl(path: string | null | undefined) {
  return path ? `${getSupabaseConfig().url}/storage/v1/object/public/${PROFILE_BUCKET}/${path}` : null;
}

export type PhotoFolder = "avatar" | "cover" | "store" | "banners";

/** Saves one cropped picture into {me}/{folder}/. Nothing chosen → { path: null }. */
export async function uploadProfilePhoto(supabase: SupabaseClient, userId: string, value: FormDataEntryValue | null, folder: PhotoFolder) {
  const f = value && typeof value === "object" && "arrayBuffer" in value && value.size > 0 ? (value as File) : null;
  if (!f) return { path: null as string | null, error: null as string | null };
  if (!TYPES[f.type] || f.size > MAX_BYTES) return { path: null, error: "Use a JPG, PNG or WebP picture under 2 MB." };
  const path = `${userId}/${folder}/${crypto.randomUUID()}.${TYPES[f.type]}`;
  const { error } = await supabase.storage.from(PROFILE_BUCKET).upload(path, f, { upsert: false, cacheControl: "31536000", contentType: f.type });
  return error ? { path: null, error: "Upload failed. Please try again." } : { path, error: null };
}

export async function removeProfileFiles(supabase: SupabaseClient, paths: (string | null | undefined)[]) {
  const list = paths.filter((p): p is string => typeof p === "string" && p.length > 0);
  if (list.length) await supabase.storage.from(PROFILE_BUCKET).remove(list);
}
