// Uploaded short videos (Cloudflare Stream): upload address, webhook
// signatures, reading Cloudflare's answer, and checks on the file.
import { describe, expect, it } from "vitest";
import {
  checkUploadRequest, createTusUpload, deleteStreamVideo, getStreamVideo, parseStreamVideo, streamUrls, tusMetadata, verifyStreamSignature, VIDEO_LIMITS,
} from "../app/modules/videos/stream";
import { embedUrl, VIDEO_HOSTS } from "../app/modules/videos/videos";

const CREDS = { accountId: "0123456789abcdef0123456789abcdef", apiToken: "tok_test" };
const UID = "fedcba9876543210fedcba9876543210";
const HOST = "customer-abc123.cloudflarestream.com";

async function sign(secret: string, time: number, body: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${time}.${body}`)));
  return `time=${time},sig1=${Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

describe("file checks (invalid media)", () => {
  it("accepts a normal phone video", () => {
    expect(checkUploadRequest({ bytes: 25_000_000, type: "video/mp4", seconds: 42 })).toEqual({ ok: true, bytes: 25_000_000, type: "video/mp4", seconds: 42 });
    expect(checkUploadRequest({ bytes: 25_000_000, type: "VIDEO/QUICKTIME", seconds: 3 }).ok).toBe(true);
  });
  it("refuses other file types, sizes and durations", () => {
    expect(checkUploadRequest({ bytes: 1000000, type: "image/png", seconds: 10 })).toEqual({ ok: false, error: "video_format" });
    expect(checkUploadRequest({ bytes: 1000000, type: "application/octet-stream", seconds: 10 })).toEqual({ ok: false, error: "video_format" });
    expect(checkUploadRequest({ bytes: VIDEO_LIMITS.maxBytes + 1, type: "video/mp4", seconds: 10 })).toEqual({ ok: false, error: "video_size" });
    expect(checkUploadRequest({ bytes: 1.5, type: "video/mp4", seconds: 10 })).toEqual({ ok: false, error: "video_size" });
    expect(checkUploadRequest({ bytes: 1000000, type: "video/mp4", seconds: 181 })).toEqual({ ok: false, error: "video_duration" });
    expect(checkUploadRequest({ bytes: 1000000, type: "video/mp4", seconds: "abc" })).toEqual({ ok: false, error: "video_duration" });
  });
  it("tus pieces meet Cloudflare's rules (≥ 5 MiB, multiple of 256 KiB)", () => {
    expect(VIDEO_LIMITS.chunkBytes).toBeGreaterThanOrEqual(5_242_880);
    expect(VIDEO_LIMITS.chunkBytes % (256 * 1024)).toBe(0);
  });
});

describe("Cloudflare upload address", () => {
  it("asks for a resumable one-time address with the duration limit and expiry", async () => {
    let seen: { url: string; headers: Headers } | null = null;
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, headers: new Headers(init.headers) };
      return new Response(null, { status: 201, headers: { Location: `https://upload.videodelivery.net/tus/${UID}?tusv2=true`, "stream-media-id": UID } });
    }) as unknown as typeof fetch;
    const r = await createTusUpload(CREDS, { bytes: 12_345_678, maxSeconds: 180, videoId: "v1", creator: "u1", now: new Date("2026-12-11T10:00:00Z") }, fake);
    expect(r).toEqual({ uploadUrl: `https://upload.videodelivery.net/tus/${UID}?tusv2=true`, uid: UID });
    expect(seen!.url).toBe(`https://api.cloudflare.com/client/v4/accounts/${CREDS.accountId}/stream?direct_user=true`);
    expect(seen!.headers.get("upload-length")).toBe("12345678");
    expect(seen!.headers.get("tus-resumable")).toBe("1.0.0");
    expect(seen!.headers.get("authorization")).toBe("Bearer tok_test");
    const meta = Object.fromEntries(seen!.headers.get("upload-metadata")!.split(",").map((p) => { const [k, v] = p.split(" "); return [k, atob(v)]; }));
    expect(meta).toEqual({ maxDurationSeconds: "180", expiry: "2026-12-11T16:00:00Z", name: "v1" });
  });
  it("fails loudly when Cloudflare refuses or answers strangely", async () => {
    const refuse = (async () => new Response("no", { status: 403 })) as unknown as typeof fetch;
    await expect(createTusUpload(CREDS, { bytes: 1, maxSeconds: 1, videoId: "v", creator: "u" }, refuse)).rejects.toThrow(/403/);
    const odd = (async () => new Response(null, { status: 201, headers: { Location: "javascript:alert(1)", "stream-media-id": "x" } })) as unknown as typeof fetch;
    await expect(createTusUpload(CREDS, { bytes: 1, maxSeconds: 1, videoId: "v", creator: "u" }, odd)).rejects.toThrow();
  });
  it("tus metadata is base64, comma separated", () => {
    expect(tusMetadata({ a: "1", flag: null })).toBe("a MQ==,flag");
  });
});

describe("Cloudflare's answer about a video", () => {
  it("reads a ready video", () => {
    const v = parseStreamVideo({
      uid: UID, readyToStream: true, duration: 41.2, thumbnail: `https://${HOST}/${UID}/thumbnails/thumbnail.jpg`,
      status: { state: "ready" }, playback: { hls: `https://${HOST}/${UID}/manifest/video.m3u8` },
    });
    expect(v).toEqual({ uid: UID, ready: true, state: "ready", errorCode: null, seconds: 41.2, host: HOST, thumbnail: `https://${HOST}/${UID}/thumbnails/thumbnail.jpg` });
  });
  it("reads errors (both spellings) and ignores strange hosts and ids", () => {
    expect(parseStreamVideo({ uid: UID, status: { state: "error", errorReasonCode: "ERR_NON_VIDEO" } })?.errorCode).toBe("ERR_NON_VIDEO");
    expect(parseStreamVideo({ uid: UID, status: { state: "error", errReasonCode: "ERR_MALFORMED_VIDEO" } })?.errorCode).toBe("ERR_MALFORMED_VIDEO");
    expect(parseStreamVideo({ uid: UID, status: { state: "error" } })?.errorCode).toBe("ERR_UNKNOWN");
    expect(parseStreamVideo({ uid: UID, readyToStream: true, playback: { hls: "https://evil.example.com/x.m3u8" } })?.host).toBeNull();
    expect(parseStreamVideo({ uid: "../../etc" })).toBeNull();
    expect(parseStreamVideo(null)).toBeNull();
  });
  it("looks a video up and deletes it with the API token", async () => {
    const calls: string[] = [];
    const fake = (async (url: string, init: RequestInit = {}) => {
      calls.push(`${init.method ?? "GET"} ${url}`);
      if (init.method === "DELETE") return new Response(null, { status: 404 });
      return Response.json({ result: { uid: UID, readyToStream: false, status: { state: "inprogress" } } });
    }) as unknown as typeof fetch;
    expect((await getStreamVideo(CREDS, UID, fake)) as unknown).toMatchObject({ uid: UID, ready: false, state: "inprogress" });
    expect(await deleteStreamVideo(CREDS, UID, fake)).toBe(true); // already gone counts as deleted
    expect(await getStreamVideo(CREDS, "bad", fake)).toBeNull();
    expect(calls).toEqual([`GET https://api.cloudflare.com/client/v4/accounts/${CREDS.accountId}/stream/${UID}`, `DELETE https://api.cloudflare.com/client/v4/accounts/${CREDS.accountId}/stream/${UID}`]);
  });
});

describe("webhook signatures", () => {
  const secret = "whsec_test_value";
  const body = JSON.stringify({ uid: UID, readyToStream: true });
  it("accepts Cloudflare's signature", async () => {
    const now = 1_800_000_000;
    expect(await verifyStreamSignature(body, await sign(secret, now, body), secret, now + 10)).toBe(true);
  });
  it("refuses a changed body, wrong secret, old message or missing header", async () => {
    const now = 1_800_000_000;
    const header = await sign(secret, now, body);
    expect(await verifyStreamSignature(body + " ", header, secret, now)).toBe(false);
    expect(await verifyStreamSignature(body, await sign("other", now, body), secret, now)).toBe(false);
    expect(await verifyStreamSignature(body, header, secret, now + 301)).toBe(false);
    expect(await verifyStreamSignature(body, null, secret, now)).toBe(false);
    expect(await verifyStreamSignature(body, "time=abc,sig1=00", secret, now)).toBe(false);
  });
});

describe("playing uploaded videos", () => {
  it("uses Cloudflare's adaptive stream and player", () => {
    expect(streamUrls(HOST, UID)).toEqual({
      hls: `https://${HOST}/${UID}/manifest/video.m3u8`,
      iframe: `https://${HOST}/${UID}/iframe`,
      thumbnail: `https://${HOST}/${UID}/thumbnails/thumbnail.jpg`,
    });
    expect(embedUrl("upload", UID, { host: HOST, muted: true })).toBe(`https://${HOST}/${UID}/iframe?autoplay=true&muted=true&loop=true&preload=auto`);
    expect(embedUrl("upload", UID, {})).toBe("about:blank");
  });
  it("the website's security rules allow the player and thumbnails", () => {
    expect(VIDEO_HOSTS.frames).toContain("https://*.cloudflarestream.com");
    expect(VIDEO_HOSTS.images).toContain("https://*.cloudflarestream.com");
  });
});
