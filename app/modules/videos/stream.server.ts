// Uploaded short videos on the server: Cloudflare Stream keys come from
// Cloudflare secrets (.dev.vars locally) and never reach the phone or the
// browser. Only this server can tell the database that a video is ready
// (with the server secret, see migration 0049).
import { env } from "cloudflare:workers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServerSecret, serverClient } from "../payments/gateways.server";
import { deleteStreamVideo, getStreamVideo, type StreamCreds, type StreamVideoState } from "./stream";

type StreamEnv = { CF_STREAM_ACCOUNT_ID?: string; CF_STREAM_API_TOKEN?: string; CF_STREAM_WEBHOOK_SECRET?: string };
const e = () => env as unknown as StreamEnv;
const clean = (v?: string) => (v && v.trim().length > 0 ? v.trim() : undefined);

/** Cloudflare Stream account id + API token (Stream:Edit), or null when not set up. */
export function getStreamCreds(): StreamCreds | null {
  const accountId = clean(e().CF_STREAM_ACCOUNT_ID);
  const apiToken = clean(e().CF_STREAM_API_TOKEN);
  return accountId && /^[0-9a-f]{32}$/.test(accountId) && apiToken ? { accountId, apiToken } : null;
}

export const getStreamWebhookSecret = () => clean(e().CF_STREAM_WEBHOOK_SECRET);

/** Uploads work only with the Stream keys AND the server secret. */
export const uploadsConfigured = () => !!getStreamCreds() && !!getServerSecret();

/** Saves what Cloudflare says about a video. Returns the new status, or null. */
export async function recordProcessed(v: StreamVideoState): Promise<"active" | "failed" | "ignored" | null> {
  const secret = getServerSecret();
  if (!secret) return null;
  const { data, error } = await serverClient().rpc("server_video_processed", {
    server_secret: secret,
    stream_uid: v.uid,
    is_ready: v.ready,
    seconds: v.seconds,
    host: v.host,
    thumbnail: v.thumbnail,
    error_code: v.errorCode,
  });
  if (error) {
    console.error("Video status not saved", v.uid, error.message);
    return null;
  }
  const result = data as "active" | "failed" | "ignored";
  // A failed video is useless: free its storage at Cloudflare now.
  if (result === "failed") {
    const creds = getStreamCreds();
    if (creds) await deleteStreamVideo(creds, v.uid).catch(() => false);
  }
  return result;
}

/** Asks Cloudflare about one video and saves the answer. */
export async function refreshFromCloudflare(uid: string) {
  const creds = getStreamCreds();
  if (!creds) return null;
  try {
    const v = await getStreamVideo(creds, uid);
    if (!v) return null;
    if ("gone" in v) return recordProcessed({ uid, ready: false, state: "error", errorCode: "ERR_UNKNOWN", seconds: null, host: null, thumbnail: null });
    return recordProcessed(v);
  } catch (err) {
    console.error("Cloudflare Stream lookup failed", uid, err);
    return null;
  }
}

/** Deletes files of deleted videos at Cloudflare (a few at a time; failures are retried later). */
export async function deleteQueuedFiles() {
  const creds = getStreamCreds();
  const secret = getServerSecret();
  if (!creds || !secret) return;
  const client = serverClient();
  const { data, error } = await client.rpc("server_take_stream_deletions", { server_secret: secret });
  if (error || !Array.isArray(data) || data.length === 0) return;
  const uids = (data as unknown[]).map((d) => (typeof d === "string" ? d : String(Object.values(d as object)[0] ?? "")));
  const failed: string[] = [];
  for (const uid of uids) {
    if (!(await deleteStreamVideo(creds, uid).catch(() => false))) failed.push(uid);
  }
  if (failed.length) await client.rpc("server_requeue_stream_deletions", { server_secret: secret, stream_uids: failed });
}

export type MyUpload = { id: string; status: string; video_ref: string; failure_reason: string | null; thumbnail_url: string | null; stream_host: string | null };

/** The signed-in person's own video row (Row Level Security: owners see theirs). */
export async function myUpload(supabase: SupabaseClient, userId: string, id: string): Promise<MyUpload | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await supabase
    .from("store_videos")
    .select("id, status, video_ref, failure_reason, thumbnail_url, stream_host")
    .eq("id", id)
    .eq("platform", "upload")
    .eq("owner_id", userId)
    .maybeSingle();
  return (data as MyUpload | null) ?? null;
}
