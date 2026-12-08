import { VIDEO_HOSTS } from "../modules/videos/videos";

// SECURITY HEADERS — extra instructions sent with every page that tell the
// browser to block common attacks.
//
//  • Content-Security-Policy (CSP): the page may only run OUR scripts (each page
//    gets a new random "nonce" that only our own <script> tags carry), and may
//    only load files from Marzeneb, Supabase and Google Fonts.
//  • X-Frame-Options / frame-ancestors: other websites can't show Marzeneb inside a
//    frame (stops "clickjacking" — tricking people into clicking hidden buttons).
//  • X-Content-Type-Options: the browser trusts the file type we send.
//  • Referrer-Policy: other sites don't see the full Marzeneb address people came from.
//  • Permissions-Policy: no camera, microphone or payment access; location only
//    for Marzeneb itself (delivery pins and the courier's live location).
//  • Strict-Transport-Security (HSTS): always use https after the first visit.
//
// If you add a new outside service (e.g. analytics or a map), add its address
// to the matching line in buildContentSecurityPolicy, or the browser will block it.

/** A new random value for every page (16 bytes, base64). */
export function createNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/** "https://abc.supabase.co/anything" → "https://abc.supabase.co" (or "" if not a valid https/http address). */
export function originOf(url: string | undefined) {
  if (!url) return "";
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : "";
  } catch {
    return "";
  }
}

export function buildContentSecurityPolicy({ nonce, supabaseUrl }: { nonce: string; supabaseUrl?: string }) {
  const supabase = originOf(supabaseUrl);
  const rules: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`],
    "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    "font-src": ["'self'", "https://fonts.gstatic.com"],
    // OpenStreetMap tiles for the delivery maps
    // Video pictures from YouTube and TikTok (store videos)
    "img-src": ["'self'", "data:", "blob:", supabase, "https://tile.openstreetmap.org", ...VIDEO_HOSTS.images],
    "media-src": ["'self'", "blob:", supabase],
    "connect-src": ["'self'", supabase],
    // Downloads end with a jump to a short-lived Supabase file link
    "form-action": ["'self'", supabase, "https://checkout.chapa.co", "https://checkout.stripe.com", "https://www.paypal.com", "https://www.sandbox.paypal.com"],
    "frame-ancestors": ["'none'"],
    // Store videos play in YouTube's and TikTok's own players
    "frame-src": VIDEO_HOSTS.frames,
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "worker-src": ["'self'"],
    "manifest-src": ["'self'"],
  };
  const policy = Object.entries(rules)
    .map(([name, values]) => [name, ...values.filter(Boolean)].join(" "))
    .join("; ");
  return `${policy}; upgrade-insecure-requests`;
}

/** Headers for every answer from the Worker (pages, page data, downloads). */
export function addBaseSecurityHeaders(headers: Headers, { https }: { https: boolean }) {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(self), payment=(), usb=(), interest-cohort=()");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  if (https) headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  return headers;
}
