// Affiliate marketers: shared rules (used by pages and tests).

export const HANDLE = /^[a-z0-9_]{3,30}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;

export type AffiliateVisit = { h: string; v: string | null; at: number };

/** Checks what a browser remembered (it can be edited by anyone, so check everything). */
export function cleanAffiliateVisit(x: unknown, now = Date.now()): AffiliateVisit | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const h = typeof o.h === "string" ? o.h.trim().toLowerCase() : "";
  const at = typeof o.at === "number" ? o.at : NaN;
  if (!HANDLE.test(h) || !Number.isFinite(at) || at > now + 5 * 60_000 || now - at > MAX_AGE_MS) return null;
  const v = typeof o.v === "string" && UUID.test(o.v) ? o.v : null;
  return { h, v, at };
}

export type OfferKind = "percent" | "fixed";

export type Offer = {
  listing_id: string; title: string; slug: string; department: string; price_minor: number; store_id: string; store_name: string;
  store_slug: string; kind: "percent" | "fixed"; percent_bps: number | null; fixed_minor: number | null; approved_videos: number;
};

export const offerValue = (o: { kind: string; percent_bps: number | null; fixed_minor: number | null }) =>
  Number(o.kind === "percent" ? o.percent_bps : o.fixed_minor);


/** Same math as the database (set_order_affiliate): rounded, never more than the item total. */
export function commissionFor(kind: OfferKind, value: number, lineTotalMinor: number, quantity: number) {
  const raw = kind === "percent" ? Math.floor((lineTotalMinor * value + 5000) / 10000) : value * quantity;
  return Math.max(0, Math.min(lineTotalMinor, raw));
}

/** "10%" or "50 ETB / item". */
export function rateLabel(kind: OfferKind | string, value: number) {
  if (kind === "percent") return `${Number((value / 100).toFixed(2))}%`;
  return `${(value / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })} ETB / item`;
}

/** Reads the seller's form: percent like "10" or "7.5" → bps; birr like "50" → cents. */
export function parseCommission(kind: string, input: string): { kind: OfferKind; amount: number } | null {
  const n = Number(String(input).replace(/,/g, "").trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  if (kind === "percent") {
    const bps = Math.round(n * 100);
    return bps >= 1 && bps <= 9000 ? { kind: "percent", amount: bps } : null;
  }
  if (kind === "fixed") {
    const minor = Math.round(n * 100);
    return minor >= 1 ? { kind: "fixed", amount: minor } : null;
  }
  return null;
}

/** The link an affiliate shares: their page, or a product with their code. */
export function affiliateLink(origin: string, handle: string, path = `/a/${handle}`) {
  if (path.startsWith("/a/")) return `${origin}${path}`;
  return `${origin}${path}${path.includes("?") ? "&" : "?"}aff=${encodeURIComponent(handle)}`;
}

export const PAYOUT_METHODS = [
  { id: "telebirr", label: "telebirr" },
  { id: "cbe_birr", label: "CBE Birr" },
  { id: "mpesa", label: "M-PESA" },
  { id: "bank", label: "Bank account" },
] as const;

export const STATE_LABEL: Record<string, string> = {
  waiting: "Waiting for the order to complete",
  payable: "Ready to be paid",
  paid: "Paid",
  cancelled: "Cancelled (refund or cancelled order)",
};

export function affiliateErrorText(m: string) {
  if (m.includes("PROGRAM_OFF")) return "The affiliate program is turned off right now.";
  if (m.includes("HANDLE_TAKEN")) return "That username is taken. Try another one.";
  if (m.includes("BAD_HANDLE")) return "Username: 3–30 small letters, numbers or _ (for example hana_reviews).";
  if (m.includes("HANDLE_LOCKED")) return "Your username can't change after approval (your shared links use it).";
  if (m.includes("SUSPENDED")) return "Your affiliate account is paused. Contact support.";
  if (m.includes("INVALID_PROFILE")) return "Check your details: name 2–80 characters, where you post (at least one link), and a payout account number (6–30 digits).";
  if (m.includes("NOT_AN_AFFILIATE")) return "Your affiliate account must be approved first.";
  if (m.includes("NOT_OPEN_FOR_AFFILIATES")) return "Tag only products that are open for affiliates.";
  if (m.includes("ONE_STORE_PER_VIDEO")) return "Tag products from ONE store per video (that store's owner approves it).";
  if (m.includes("OWN_STORE")) return "You can't earn commission on your own store.";
  if (m.includes("TAG_1_TO_5")) return "Tag at least 1 and at most 5 products.";
  if (m.includes("ALREADY_ADDED")) return "This video was already submitted to that store.";
  if (m.includes("INVALID_VIDEO")) return "Check the title (1–150 characters) and the caption (up to 500).";
  if (m.includes("TOO_MANY")) return "You submitted many videos today. Please try again tomorrow.";
  if (m.includes("BAD_COMMISSION")) return "Commission: a percent up to the admin's limit, or a fixed amount lower than the price.";
  if (m.includes("NOTE_REQUIRED")) return "Tell the affiliate why (at least 5 characters) so they can make a better video.";
  if (m.includes("VIDEO_NOT_FOUND") || m.includes("LISTING_NOT_FOUND")) return "Not found. Reload the page.";
  if (m.includes("ALREADY_REVIEWED")) return "This video is already approved.";
  if (m.includes("REFERENCE_REQUIRED")) return "Type the payment reference (telebirr or bank transaction number).";
  if (m.includes("NOTHING_OWED")) return "Nothing is ready to be paid for this affiliate.";
  if (m.includes("REASON_REQUIRED")) return "Please type a reason (at least 5 characters).";
  if (m.includes("NOT_ALLOWED")) return "You are not allowed to do this.";
  if (m.includes("does not exist") || m.includes("Could not find")) return "Run migration 0045 first (Supabase → SQL Editor).";
  return "This can't be done now. Reload the page and try again.";
}
