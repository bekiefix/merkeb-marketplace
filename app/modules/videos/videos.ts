// YouTube and TikTok links → the video id, the player address and a picture.
// Marzeneb never copies the video: it plays in the platform's own player.

/** "upload": a video the seller uploaded from the phone app (Cloudflare Stream, migration 0049). */
export type Platform = "youtube" | "tiktok" | "facebook" | "snapchat" | "upload";
export const PLATFORM_NAME: Record<Platform, string> = { youtube: "YouTube", tiktok: "TikTok", facebook: "Facebook", snapchat: "Snapchat", upload: "Marzeneb" };
/** Short links (vm.tiktok.com, fb.watch, t.snapchat.com…) must be opened on the server first. */
export type ParsedVideo = { platform: Platform; ref: string; vertical: boolean } | { platform: "short"; url: string };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** Reads a pasted link. Short TikTok links (vm.tiktok.com/…) must be opened on the server first. */
export function parseVideoUrl(input: string): ParsedVideo | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  const parts = u.pathname.split("/").filter(Boolean);

  if (host === "youtu.be") {
    const id = parts[0];
    return id && YT_ID.test(id) ? { platform: "youtube", ref: id, vertical: false } : null;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (parts[0] === "watch") {
      const id = u.searchParams.get("v") ?? "";
      return YT_ID.test(id) ? { platform: "youtube", ref: id, vertical: false } : null;
    }
    if (["shorts", "embed", "live", "v"].includes(parts[0]) && parts[1] && YT_ID.test(parts[1])) {
      return { platform: "youtube", ref: parts[1], vertical: parts[0] === "shorts" };
    }
    return null;
  }
  if (host === "tiktok.com") {
    // tiktok.com/@shop/video/7234567890123456789 or /embed/v2/… or /player/v1/…
    const i = parts.findIndex((p) => p === "video" || p === "v2" || p === "v1");
    const id = i >= 0 ? parts[i + 1] : undefined;
    return id && /^[0-9]{8,25}$/.test(id) ? { platform: "tiktok", ref: id, vertical: true } : null;
  }
  if (host === "vm.tiktok.com" || host === "vt.tiktok.com") {
    return parts[0] ? { platform: "short", url: `https://${host}/${parts[0]}/` } : null;
  }
  // Facebook: /<page>/videos/<id>, /watch/?v=<id>, /reel/<id>, /video.php?v=<id>; fb.watch and /share/… are short links
  if (host === "facebook.com" || host === "fb.com") {
    const v = u.searchParams.get("v");
    if ((parts[0] === "watch" || parts[0] === "video.php") && v && /^[0-9]{5,25}$/.test(v)) return { platform: "facebook", ref: v, vertical: false };
    const i = parts.findIndex((p) => p === "videos" || p === "reel" || p === "reels");
    const id = i >= 0 ? parts[i + 1] : undefined;
    if (id && /^[0-9]{5,25}$/.test(id)) return { platform: "facebook", ref: id, vertical: parts[i] !== "videos" };
    if (parts[0] === "share" && parts.length >= 2) return { platform: "short", url: `https://www.facebook.com/${parts.join("/")}/` };
    return null;
  }
  if (host === "fb.watch") return parts[0] ? { platform: "short", url: `https://fb.watch/${parts[0]}/` } : null;
  // Snapchat Spotlight: snapchat.com/spotlight/<id> (t.snapchat.com/… is a short link)
  if (host === "snapchat.com") {
    const i = parts.indexOf("spotlight");
    const id = i >= 0 ? parts[i + 1] : undefined;
    return id && /^[A-Za-z0-9_-]{10,200}$/.test(id) ? { platform: "snapchat", ref: id, vertical: true } : null;
  }
  if (host === "t.snapchat.com") return parts[0] ? { platform: "short", url: `https://t.snapchat.com/${parts[0]}` } : null;
  return null;
}

/**
 * The official player. Plays by itself; YouTube and TikTok also start again
 * when the video ends. Browsers only let a video start by itself WITH sound
 * after the visitor has tapped the page once — before that it starts muted
 * and the "Tap for sound" button turns the sound on (see unmuteMessage).
 */
export function embedUrl(platform: Platform, ref: string, opts: { muted?: boolean; origin?: string; host?: string | null } = {}) {
  const mute = opts.muted ?? true;
  switch (platform) {
    case "youtube":
      return `https://www.youtube-nocookie.com/embed/${ref}?autoplay=1&mute=${mute ? 1 : 0}&loop=1&playlist=${ref}&playsinline=1&rel=0&modestbranding=1&enablejsapi=1${opts.origin ? `&origin=${encodeURIComponent(opts.origin)}` : ""}`;
    case "tiktok":
      return `https://www.tiktok.com/player/v1/${ref}?autoplay=1&loop=1&rel=0&description=0&music_info=0&volume_control=1`;
    case "facebook":
      return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(`https://www.facebook.com/watch/?v=${ref}`)}&show_text=false&autoplay=true&mute=${mute ? 1 : 0}&allowfullscreen=true`;
    case "snapchat":
      return `https://www.snapchat.com/spotlight/${ref}/embed`;
    case "upload":
      // Cloudflare Stream's player (adaptive quality); host = customer-….cloudflarestream.com
      return opts.host ? `https://${opts.host}/${ref}/iframe?autoplay=true&muted=${mute}&loop=true&preload=auto` : "about:blank";
  }
}

/** Message that turns the sound on inside a player that is already playing (YouTube and TikTok support it). */
export function unmuteMessage(platform: Platform): { message: unknown; origin: string } | null {
  if (platform === "youtube") return { message: JSON.stringify({ event: "command", func: "unMute", args: [] }), origin: "https://www.youtube-nocookie.com" };
  if (platform === "tiktok") return { message: { type: "unMute", value: undefined, "x-tiktok-player": true }, origin: "https://www.tiktok.com" };
  return null;
}

export function thumbnailFor(platform: Platform, ref: string, stored: string | null) {
  if (stored) return stored;
  return platform === "youtube" ? `https://i.ytimg.com/vi/${ref}/hqdefault.jpg` : null;
}

export function compactCount(n: number, locale = "en") {
  try {
    return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(n);
  } catch {
    return String(n);
  }
}

export const VIDEO_HOSTS = {
  frames: ["https://www.youtube-nocookie.com", "https://www.tiktok.com", "https://www.facebook.com", "https://www.snapchat.com", "https://*.cloudflarestream.com"],
  images: ["https://i.ytimg.com", "https://*.tiktokcdn.com", "https://*.tiktokcdn-us.com", "https://*.tiktokcdn-eu.com", "https://*.cloudflarestream.com"],
};
