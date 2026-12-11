// Cloudflare Stream: where uploaded short videos are stored, converted to
// adaptive streaming (HLS/DASH in several qualities) and delivered.
//
// The phone never gets the Cloudflare API token. The website's server asks
// Cloudflare for a ONE-TIME upload address (tus, resumable, expires, has a
// duration limit) and gives only that address to the phone, which sends the
// file there in 5 MB pieces and can resume after a broken connection.
//
// Kept free of Cloudflare Workers imports so it can be tested directly.
import { sameHex } from "../payments/webhook-signature";

export type StreamCreds = { accountId: string; apiToken: string };

/** Upload limits (the database checks the same numbers: migration 0049). */
export const VIDEO_LIMITS = {
  minSeconds: 3,
  maxSeconds: 180,
  maxBytes: 300 * 1024 * 1024,
  types: ["video/mp4", "video/quicktime", "video/webm", "video/3gpp"] as const,
  /** tus pieces: Cloudflare needs at least 5 MiB and a multiple of 256 KiB. */
  chunkBytes: 5 * 1024 * 1024,
  /** How long the one-time upload address works. */
  uploadHours: 6,
};

const API = "https://api.cloudflare.com/client/v4/accounts";
const UID = /^[0-9a-f]{32}$/;
const HOST = /^customer-[a-z0-9]{1,64}\.cloudflarestream\.com$/;

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

/** tus "Upload-Metadata": key base64(value) pairs, comma-separated. */
export function tusMetadata(fields: Record<string, string | null>) {
  return Object.entries(fields)
    .map(([k, v]) => (v === null ? k : `${k} ${b64(v)}`))
    .join(",");
}

/**
 * Asks Cloudflare for a one-time resumable upload address.
 * Returns the address the phone uploads to, and the Cloudflare video id.
 */
export async function createTusUpload(
  creds: StreamCreds,
  o: { bytes: number; maxSeconds: number; videoId: string; creator: string; now?: Date },
  fetcher: typeof fetch = fetch,
): Promise<{ uploadUrl: string; uid: string }> {
  const expiry = new Date((o.now ?? new Date()).getTime() + VIDEO_LIMITS.uploadHours * 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const res = await fetcher(`${API}/${creds.accountId}/stream?direct_user=true`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${creds.apiToken}`,
      "Tus-Resumable": "1.0.0",
      "Upload-Length": String(o.bytes),
      "Upload-Creator": o.creator,
      "Upload-Metadata": tusMetadata({ maxDurationSeconds: String(o.maxSeconds), expiry, name: o.videoId }),
    },
    signal: AbortSignal.timeout(10_000),
  });
  const uploadUrl = res.headers.get("location") ?? "";
  const uid = res.headers.get("stream-media-id") ?? "";
  if (res.status !== 201 || !/^https:\/\/[^\s]+$/.test(uploadUrl) || !UID.test(uid)) {
    throw new Error(`Cloudflare Stream upload address failed (${res.status})`);
  }
  return { uploadUrl, uid };
}

export type StreamVideoState = {
  uid: string;
  ready: boolean;
  state: string;
  errorCode: string | null;
  seconds: number | null;
  host: string | null;
  thumbnail: string | null;
};

/** Reads the parts we need from Cloudflare's video details (API result or webhook body). */
export function parseStreamVideo(v: unknown): StreamVideoState | null {
  if (!v || typeof v !== "object") return null;
  const o = v as {
    uid?: unknown; readyToStream?: unknown; duration?: unknown; thumbnail?: unknown;
    status?: { state?: unknown; errorReasonCode?: unknown; errReasonCode?: unknown };
    playback?: { hls?: unknown };
  };
  if (typeof o.uid !== "string" || !UID.test(o.uid)) return null;
  let host: string | null = null;
  if (typeof o.playback?.hls === "string") {
    try {
      const h = new URL(o.playback.hls).hostname;
      host = HOST.test(h) ? h : null;
    } catch {
      host = null;
    }
  }
  const code = o.status?.errorReasonCode ?? o.status?.errReasonCode;
  const state = typeof o.status?.state === "string" ? o.status.state : "unknown";
  const seconds = typeof o.duration === "number" && o.duration > 0 ? o.duration : null;
  return {
    uid: o.uid,
    ready: o.readyToStream === true,
    state,
    errorCode: state === "error" ? (typeof code === "string" && code ? code.slice(0, 60) : "ERR_UNKNOWN") : null,
    seconds,
    host,
    thumbnail: typeof o.thumbnail === "string" ? o.thumbnail : null,
  };
}

/** Asks Cloudflare how a video is doing (never trusts what a webhook body says). */
export async function getStreamVideo(creds: StreamCreds, uid: string, fetcher: typeof fetch = fetch) {
  if (!UID.test(uid)) return null;
  const res = await fetcher(`${API}/${creds.accountId}/stream/${uid}`, {
    headers: { Authorization: `Bearer ${creds.apiToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 404) return { gone: true as const };
  if (!res.ok) throw new Error(`Cloudflare Stream lookup failed (${res.status})`);
  const body = (await res.json()) as { result?: unknown };
  return parseStreamVideo(body.result);
}

/** Deletes a video at Cloudflare. Already gone counts as deleted. */
export async function deleteStreamVideo(creds: StreamCreds, uid: string, fetcher: typeof fetch = fetch) {
  if (!UID.test(uid)) return true;
  const res = await fetcher(`${API}/${creds.accountId}/stream/${uid}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${creds.apiToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  return res.ok || res.status === 404;
}

export const STREAM_TOLERANCE_SECONDS = 300;

async function hmacHex(secret: string, message: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Cloudflare signs Stream webhooks: "Webhook-Signature: time=<unix>,sig1=<hex>",
 * sig1 = HMAC-SHA256(secret, "<time>.<raw body>"). Older than 5 minutes is refused.
 */
export async function verifyStreamSignature(rawBody: string, header: string | null, secret: string, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const time = Number(parts.time);
  const sig = parts.sig1 ?? "";
  if (!Number.isInteger(time) || !sig) return false;
  if (Math.abs(nowSeconds - time) > STREAM_TOLERANCE_SECONDS) return false;
  return sameHex(sig, await hmacHex(secret, `${time}.${rawBody}`));
}

/** Where the phone plays the video (adaptive HLS) and where the website embeds it. */
export const streamUrls = (host: string, uid: string) => ({
  hls: `https://${host}/${uid}/manifest/video.m3u8`,
  iframe: `https://${host}/${uid}/iframe`,
  thumbnail: `https://${host}/${uid}/thumbnails/thumbnail.jpg`,
});

/** Checks what the phone says about the file before anything is created. */
export function checkUploadRequest(b: { bytes?: unknown; type?: unknown; seconds?: unknown }):
  | { ok: true; bytes: number; type: string; seconds: number }
  | { ok: false; error: "video_format" | "video_size" | "video_duration" } {
  const type = typeof b.type === "string" ? b.type.toLowerCase() : "";
  if (!(VIDEO_LIMITS.types as readonly string[]).includes(type)) return { ok: false, error: "video_format" };
  const bytes = Number(b.bytes);
  if (!Number.isInteger(bytes) || bytes < 10_240 || bytes > VIDEO_LIMITS.maxBytes) return { ok: false, error: "video_size" };
  const seconds = Number(b.seconds);
  if (!Number.isFinite(seconds) || seconds < VIDEO_LIMITS.minSeconds || seconds > VIDEO_LIMITS.maxSeconds) return { ok: false, error: "video_duration" };
  return { ok: true, bytes, type, seconds };
}
