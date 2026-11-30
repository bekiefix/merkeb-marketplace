// Seller verification (server-only). Documents live in the PRIVATE
// "verification-docs" bucket; links to them expire after 5 minutes.
import type { SupabaseClient } from "@supabase/supabase-js";

export const DOCS_BUCKET = "verification-docs";
const TYPES: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_DOCS = 3;

export type VerificationRequest = {
  id: string;
  store_id: string;
  business_name: string;
  business_type: "individual" | "registered_business";
  tin_number: string | null;
  note: string | null;
  document_paths: string[];
  document_count: number;
  status: "pending" | "approved" | "rejected";
  decided_at: string | null;
  decision_reason: string | null;
  documents_deleted_at: string | null;
  created_at: string;
};
export const REQUEST_COLUMNS =
  "id, store_id, business_name, business_type, tin_number, note, document_paths, document_count, status, decided_at, decision_reason, documents_deleted_at, created_at";

/** Check and upload 1–3 files. On any problem nothing stays uploaded. */
export async function uploadDocuments(supabase: SupabaseClient, storeId: string, files: File[]) {
  if (files.length < 1 || files.length > MAX_DOCS) return { error: `Add 1 to ${MAX_DOCS} documents.` };
  for (const f of files) {
    if (!TYPES[f.type]) return { error: `"${f.name}" isn't a PDF, JPG, PNG or WebP file.` };
    if (f.size === 0 || f.size > MAX_BYTES) return { error: `"${f.name}" is larger than 5 MB.` };
  }
  const paths: string[] = [];
  for (const f of files) {
    const path = `${storeId}/${crypto.randomUUID()}.${TYPES[f.type]}`;
    const { error } = await supabase.storage.from(DOCS_BUCKET).upload(path, f, { contentType: f.type, upsert: false });
    if (error) {
      if (paths.length) await supabase.storage.from(DOCS_BUCKET).remove(paths);
      return { error: "A document couldn't be uploaded. Please try again." };
    }
    paths.push(path);
  }
  return { paths };
}

export async function removeDocuments(supabase: SupabaseClient, paths: string[]) {
  if (paths.length === 0) return true;
  const { error } = await supabase.storage.from(DOCS_BUCKET).remove(paths);
  return !error;
}

/** Short-lived links so staff can open the documents. */
export async function signDocuments(supabase: SupabaseClient, paths: string[]) {
  if (paths.length === 0) return [];
  const { data } = await supabase.storage.from(DOCS_BUCKET).createSignedUrls(paths, 300);
  return (data ?? []).map((d, i) => ({
    url: d.signedUrl ?? null,
    label: `Document ${i + 1} (${(d.path ?? paths[i]).split(".").pop()?.toUpperCase()})`,
  }));
}

export function verificationErrorText(message: string) {
  if (message.includes("ALREADY_VERIFIED")) return "Your store is already verified.";
  if (message.includes("ALREADY_PENDING")) return "You already have a request waiting for review.";
  if (message.includes("TOO_MANY_REQUESTS")) return "You've sent 3 requests in the last 30 days. Please wait before trying again.";
  if (message.includes("STORE_SUSPENDED")) return "Your store is suspended, so it can't be verified now.";
  if (message.includes("INVALID_TIN")) return "A TIN has exactly 10 digits (or leave it empty).";
  if (message.includes("INVALID_BUSINESS_NAME")) return "Write the business or seller name (2–120 characters).";
  if (message.includes("INVALID_DOCUMENTS")) return "The documents couldn't be attached. Please choose them again.";
  if (message.includes("ALREADY_DECIDED")) return "This request was already decided.";
  if (message.includes("NO_STORE")) return "Open a store first.";
  return null;
}
