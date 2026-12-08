// Analytics helpers shared by the server and the pages (no server imports).

// --- Date ranges ---------------------------------------------------------------
export const PRESETS = [
  { id: "today", label: "Today", days: 1 },
  { id: "7d", label: "7 days", days: 7 },
  { id: "30d", label: "30 days", days: 30 },
  { id: "90d", label: "90 days", days: 90 },
  { id: "365d", label: "12 months", days: 365 },
  { id: "ytd", label: "This year", days: 0 },
] as const;
export type PresetId = (typeof PRESETS)[number]["id"] | "custom";

/** Today's date in Ethiopia (UTC+3), as YYYY-MM-DD. */
export function ethiopianToday(now = new Date()) {
  return new Date(now.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
}
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const isDate = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** Reads ?range=30d or ?from=…&to=… (max 800 days, never in the future). */
export function readRange(url: URL, now = new Date()) {
  const today = ethiopianToday(now);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (isDate(from) && isDate(to) && from <= to) {
    const end = to > today ? today : to;
    const start = Date.parse(end) - Date.parse(from) > 799 * 86400_000 ? addDays(end, -799) : from;
    return { preset: "custom" as PresetId, from: start <= end ? start : end, to: end };
  }
  const id = (url.searchParams.get("range") ?? "30d") as PresetId;
  const preset = PRESETS.find((p) => p.id === id) ?? PRESETS[2];
  if (preset.id === "ytd") return { preset: preset.id as PresetId, from: `${today.slice(0, 4)}-01-01`, to: today };
  return { preset: preset.id as PresetId, from: addDays(today, -(preset.days - 1)), to: today };
}

export function rangeQuery(r: { preset: PresetId; from: string; to: string }) {
  return r.preset === "custom" ? `from=${r.from}&to=${r.to}` : `range=${r.preset}`;
}

/** % change from the previous period (null when there is nothing to compare). */
export function pctChange(current: number | null | undefined, previous: number | null | undefined) {
  if (current === null || current === undefined || previous === null || previous === undefined) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

export function share(part: number, whole: number) {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
}

// --- Formatting --------------------------------------------------------------------
export function birr(minor: number | null | undefined, compact = false) {
  if (minor === null || minor === undefined) return "—";
  const v = minor / 100;
  if (compact && Math.abs(v) >= 1000) {
    return `ETB ${new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v)}`;
  }
  return `ETB ${new Intl.NumberFormat("en", { maximumFractionDigits: v % 1 === 0 ? 0 : 2, minimumFractionDigits: 0 }).format(v)}`;
}
export function num(n: number | null | undefined, compact = false) {
  if (n === null || n === undefined) return "—";
  return new Intl.NumberFormat("en", compact && Math.abs(n) >= 10000 ? { notation: "compact", maximumFractionDigits: 1 } : {}).format(n);
}
export function pct(n: number | null | undefined) {
  return n === null || n === undefined ? "—" : `${n.toFixed(1).replace(/\.0$/, "")}%`;
}
export function shortDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

// --- Where a visit came from ----------------------------------------------------------
const SOURCES: [RegExp, string][] = [
  [/(^|\.)google\./, "google"],
  [/(^|\.)bing\.com$/, "bing"],
  [/(^|\.)yandex\./, "yandex"],
  [/(^|\.)duckduckgo\.com$/, "duckduckgo"],
  [/(^|\.)yahoo\./, "yahoo"],
  [/(^|\.)(t\.me|telegram\.(org|me))$/, "telegram"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|m\.facebook\.com)$/, "facebook"],
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)tiktok\.com$/, "tiktok"],
  [/(^|\.)(twitter\.com|x\.com|t\.co)$/, "x"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "whatsapp"],
  [/(^|\.)linkedin\.com$/, "linkedin"],
  [/(^|\.)(chatgpt\.com|openai\.com)$/, "chatgpt"],
];

/** "google", "telegram", "direct", or the other site's name. utm_source wins. */
export function classifySource(referrer: string | null | undefined, utmSource: string | null | undefined, ownHost: string) {
  const utm = (utmSource ?? "").toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 40);
  if (utm) return utm;
  if (!referrer) return "direct";
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return "direct";
  }
  if (!host || host === ownHost || host.endsWith(`.${ownHost}`)) return "internal";
  for (const [re, name] of SOURCES) if (re.test(host)) return name;
  return host.replace(/^www\./, "").slice(0, 60);
}

export function classifyDevice(userAgent: string | null | undefined): "mobile" | "tablet" | "desktop" {
  const ua = userAgent ?? "";
  if (/iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua)) return "tablet";
  if (/Mobi|iPhone|iPod|Android|Opera Mini|IEMobile|KAIOS/i.test(ua)) return "mobile";
  return "desktop";
}

export const SOURCE_LABEL: Record<string, string> = {
  direct: "Direct / typed", google: "Google", bing: "Bing", yandex: "Yandex", duckduckgo: "DuckDuckGo", yahoo: "Yahoo",
  telegram: "Telegram", facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", x: "X (Twitter)",
  youtube: "YouTube", whatsapp: "WhatsApp", linkedin: "LinkedIn", chatgpt: "ChatGPT", internal: "Inside Marzeneb",
};
export const STATUS_LABEL: Record<string, string> = {
  awaiting_payment: "Awaiting payment", paid: "Paid", processing: "Processing", shipped: "Shipped",
  delivered: "Delivered", completed: "Completed", cancelled: "Cancelled",
};
export const FUNNEL_LABEL: Record<string, string> = {
  visited: "Visited", viewed_listing: "Viewed a product", opened_cart: "Opened cart", opened_checkout: "Opened checkout", paid: "Paid an order",
};
export const KIND_LABEL: Record<string, string> = {
  home: "Home", department: "Departments", category: "Categories", store: "Store pages", listing: "Product pages",
  search: "Search", cart: "Cart", checkout: "Checkout", help: "Help", feed: "Feed", other: "Other",
};
export const COUNTRY_NAME = (code: string) => {
  if (code === "??") return "Unknown";
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
};

// --- CSV ------------------------------------------------------------------------------
export function toCsv(rows: Record<string, unknown>[]) {
  if (rows.length === 0) return "";
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formulas
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
