// YouTube and TikTok links → the video id, the player address and a picture.
// Marzeneb never copies the video: it plays in the platform's own player.

export type Platform = "youtube" | "tiktok";
export type ParsedVideo = { platform: Platform; ref: string; vertical: boolean } | { platform: "tiktok-short"; url: string };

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
    return parts[0] ? { platform: "tiktok-short", url: `https://${host}/${parts[0]}/` } : null;
  }
  return null;
}

/**
 * The official player (YouTube's privacy-enhanced one). Plays by itself and
 * starts again when it ends, like TikTok. Browsers only allow videos to start
 * by themselves without sound, so the sound starts off (tap 🔊 in the player).
 */
export function embedUrl(platform: Platform, ref: string, opts: { muted?: boolean } = {}) {
  const mute = opts.muted ?? true;
  return platform === "youtube"
    ? `https://www.youtube-nocookie.com/embed/${ref}?autoplay=1&mute=${mute ? 1 : 0}&loop=1&playlist=${ref}&playsinline=1&rel=0&modestbranding=1`
    : `https://www.tiktok.com/player/v1/${ref}?autoplay=1&loop=1&rel=0&description=0&music_info=0`;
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
  frames: ["https://www.youtube-nocookie.com", "https://www.tiktok.com"],
  images: ["https://i.ytimg.com", "https://*.tiktokcdn.com", "https://*.tiktokcdn-us.com", "https://*.tiktokcdn-eu.com"],
};
