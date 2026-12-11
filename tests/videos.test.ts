import { vi } from "vitest";
vi.mock("cloudflare:workers", () => ({ env: {} }));
import { describe, expect, it } from "vitest";
import { embedUrl, parseVideoUrl, thumbnailFor, unmuteMessage } from "../app/modules/videos/videos";
import { inspectVideoLink } from "../app/modules/videos/videos.server";
import { buildContentSecurityPolicy } from "../app/lib/security-headers";

describe("video links", () => {
  it("reads YouTube links", () => {
    expect(parseVideoUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10")).toEqual({ platform: "youtube", ref: "dQw4w9WgXcQ", vertical: false });
    expect(parseVideoUrl("https://youtu.be/dQw4w9WgXcQ?si=x")).toEqual({ platform: "youtube", ref: "dQw4w9WgXcQ", vertical: false });
    expect(parseVideoUrl("https://m.youtube.com/shorts/dQw4w9WgXcQ")).toEqual({ platform: "youtube", ref: "dQw4w9WgXcQ", vertical: true });
    expect(parseVideoUrl("https://youtube.com/watch?v=short")).toBeNull();
  });
  it("reads TikTok links and refuses others", () => {
    expect(parseVideoUrl("https://www.tiktok.com/@abebe.phones/video/7234567890123456789?lang=en")).toEqual({ platform: "tiktok", ref: "7234567890123456789", vertical: true });
    expect(parseVideoUrl("https://vm.tiktok.com/ZMabc123/")).toEqual({ platform: "short", url: "https://vm.tiktok.com/ZMabc123/" });
    expect(parseVideoUrl("https://evil.example/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseVideoUrl("javascript:alert(1)")).toBeNull();
  });
  it("reads Facebook and Snapchat links", () => {
    expect(parseVideoUrl("https://www.facebook.com/abebephones/videos/1234567890123/")).toEqual({ platform: "facebook", ref: "1234567890123", vertical: false });
    expect(parseVideoUrl("https://m.facebook.com/watch/?v=1234567890123")).toEqual({ platform: "facebook", ref: "1234567890123", vertical: false });
    expect(parseVideoUrl("https://www.facebook.com/reel/987654321012345")).toEqual({ platform: "facebook", ref: "987654321012345", vertical: true });
    expect(parseVideoUrl("https://fb.watch/abcDEF123/")).toEqual({ platform: "short", url: "https://fb.watch/abcDEF123/" });
    expect(parseVideoUrl("https://www.facebook.com/share/v/1AbCdEf/")).toEqual({ platform: "short", url: "https://www.facebook.com/share/v/1AbCdEf/" });
    expect(parseVideoUrl("https://www.snapchat.com/spotlight/W7_EDlXWTBiXAEEniNoMPwAAYc2t2ZWx6ZGh1AZM")).toEqual({ platform: "snapchat", ref: "W7_EDlXWTBiXAEEniNoMPwAAYc2t2ZWx6ZGh1AZM", vertical: true });
    expect(parseVideoUrl("https://t.snapchat.com/AbCdEf12")).toEqual({ platform: "short", url: "https://t.snapchat.com/AbCdEf12" });
    expect(parseVideoUrl("https://www.facebook.com/abebephones")).toBeNull();
  });

  it("asks the players to start with or without sound", () => {
    expect(embedUrl("youtube", "dQw4w9WgXcQ", { muted: false })).toContain("mute=0");
    expect(embedUrl("youtube", "dQw4w9WgXcQ")).toContain("enablejsapi=1");
    expect(embedUrl("facebook", "1234567890123", { muted: false })).toContain("autoplay=true&mute=0");
    expect(embedUrl("snapchat", "W7_EDlXWTBiXAEEniNoMPw")).toBe("https://www.snapchat.com/spotlight/W7_EDlXWTBiXAEEniNoMPw/embed");
    expect(unmuteMessage("tiktok")?.message).toEqual({ type: "unMute", value: undefined, "x-tiktok-player": true });
    expect(unmuteMessage("snapchat")).toBeNull();
  });

  it("builds player and picture addresses", () => {
    expect(embedUrl("youtube", "dQw4w9WgXcQ")).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/);
    expect(embedUrl("tiktok", "7234567890123456789")).toMatch(/^https:\/\/www\.tiktok\.com\/player\/v1\/7234567890123456789\?autoplay=1&loop=1/);
    // Plays by itself, starts again at the end, no sound until allowed
    expect(embedUrl("youtube", "dQw4w9WgXcQ")).toContain("autoplay=1&mute=1&loop=1&playlist=dQw4w9WgXcQ");
    expect(embedUrl("youtube", "dQw4w9WgXcQ", { muted: false })).toContain("mute=0");
    expect(thumbnailFor("youtube", "dQw4w9WgXcQ", null)).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  });
  it("opens short TikTok links and reads the title and picture", async () => {
    const fake = (async (url: string) => {
      if (url.startsWith("https://vm.tiktok.com")) return new Response(null, { status: 301, headers: { location: "https://www.tiktok.com/@shop/video/7234567890123456789" } });
      return Response.json({ title: "New Galaxy unboxing", thumbnail_url: "https://p16-sign.tiktokcdn.com/obj/abc.jpeg" });
    }) as typeof fetch;
    expect(await inspectVideoLink("https://vm.tiktok.com/ZMabc123/", fake)).toEqual({
      platform: "tiktok", ref: "7234567890123456789", vertical: true, title: "New Galaxy unboxing", thumbnail: "https://p16-sign.tiktokcdn.com/obj/abc.jpeg",
    });
    const bad = (async () => Response.json({ thumbnail_url: "https://evil.example/x.jpg" })) as unknown as typeof fetch;
    expect((await inspectVideoLink("https://www.tiktok.com/@s/video/7234567890123456789", bad))?.thumbnail).toBeNull();
  });
  it("lets only the video players (YouTube, TikTok, Facebook, Snapchat, Cloudflare Stream) into frames", () => {
    const csp = buildContentSecurityPolicy({ nonce: "n" });
    expect(csp).toContain("frame-src https://www.youtube-nocookie.com https://www.tiktok.com https://www.facebook.com https://www.snapchat.com https://*.cloudflarestream.com;");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
