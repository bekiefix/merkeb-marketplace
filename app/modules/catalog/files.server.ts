// Digital product files in the PRIVATE "digital-files" bucket (server-only).
import type { SupabaseClient } from "@supabase/supabase-js";

export const FILE_BUCKET = "digital-files";
export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const LINK_SECONDS = 5 * 60; // download links expire after 5 minutes

const TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/x-zip-compressed": "zip",
  "application/epub+zip": "epub",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "video/mp4": "mp4",
  "image/png": "png",
  "image/jpeg": "jpg",
  "text/plain": "txt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};
export const ACCEPT = Object.keys(TYPES).join(",");

export type ListingFile = { id: string; listing_id: string; file_name: string; size_bytes: number; mime_type: string; created_at: string };

export async function getListingFiles(supabase: SupabaseClient, listingIds: string[]) {
  if (listingIds.length === 0) return [] as ListingFile[];
  const { data } = await supabase
    .from("listing_files")
    .select("id, listing_id, file_name, size_bytes, mime_type, created_at")
    .in("listing_id", listingIds)
    .order("created_at");
  return (data as ListingFile[] | null) ?? [];
}

/** Keeps a readable file name for the buyer, without anything dangerous. */
function cleanName(name: string) {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim();
  return (cleaned || "file").slice(0, 150);
}

export async function uploadDigitalFile(
  supabase: SupabaseClient,
  { storeId, listingId, file }: { storeId: string; listingId: string; file: File | null },
): Promise<{ ok: boolean; message: string }> {
  if (!file || typeof file !== "object" || file.size === 0) return { ok: false, message: "Choose a file to upload." };
  const ext = TYPES[file.type];
  if (!ext) return { ok: false, message: "This file type isn't allowed. Use PDF, ZIP, EPUB, MP3, MP4, images or Office files." };
  if (file.size > MAX_FILE_BYTES) return { ok: false, message: "The file is larger than 25 MB." };

  const { count } = await supabase.from("listing_files").select("id", { count: "exact", head: true }).eq("listing_id", listingId);
  if ((count ?? 0) >= MAX_FILES) return { ok: false, message: `A listing can have at most ${MAX_FILES} files.` };

  const path = `${storeId}/${listingId}/${crypto.randomUUID()}.${ext}`;
  const upload = await supabase.storage.from(FILE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (upload.error) return { ok: false, message: "Upload failed. Please check your connection and try again." };

  const { error } = await supabase.from("listing_files").insert({
    listing_id: listingId,
    store_id: storeId,
    path,
    file_name: cleanName(file.name),
    size_bytes: file.size,
    mime_type: file.type,
  });
  if (error) {
    await supabase.storage.from(FILE_BUCKET).remove([path]);
    return { ok: false, message: /at most/i.test(error.message) ? `A listing can have at most ${MAX_FILES} files.` : "Couldn't save the file." };
  }
  return { ok: true, message: "File uploaded. Buyers can download it after paying." };
}

export async function deleteDigitalFile(supabase: SupabaseClient, listingId: string, fileId: string) {
  const { data: row } = await supabase
    .from("listing_files")
    .select("id, path")
    .eq("id", fileId)
    .eq("listing_id", listingId)
    .maybeSingle();
  if (!row) return false;
  const { error } = await supabase.from("listing_files").delete().eq("id", fileId);
  if (error) return false;
  await supabase.storage.from(FILE_BUCKET).remove([row.path as string]);
  return true;
}

/** Checks the purchase in the database, records the download, and makes a 5-minute link. */
export async function createDownloadLink(supabase: SupabaseClient, fileId: string) {
  const { data, error } = await supabase.rpc("request_download", { target_file: fileId });
  const row = (data as { path: string; file_name: string }[] | null)?.[0];
  if (error || !row) return null;
  const signed = await supabase.storage.from(FILE_BUCKET).createSignedUrl(row.path, LINK_SECONDS, { download: row.file_name });
  return signed.data?.signedUrl ?? null;
}

export { formatBytes } from "../../lib/format";
