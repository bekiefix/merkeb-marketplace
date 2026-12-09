// The site design that the Designer edits (shared by server and browser).

export const LOCALES5 = ["en", "am", "om", "ar", "fr"] as const;
export type Text5 = Partial<Record<(typeof LOCALES5)[number], string>>;
export type MenuLink = { href: string; label: Text5 };
export type FooterColumn = { title: Text5; links: MenuLink[] };
export type HomeSection = { type: "slideshow" } | { type: "row"; source: string; title: Text5 };
export type Theme = { brand: string; accent: string; background: string; text: string; radius: "rounded" | "soft" | "square"; font: "inter" | "system" | "noto" };
export type Announcement = { enabled: boolean; href: string | null; text: Text5 };
export type SiteDesign = { theme: Theme; logo_path: string | null; announcement: Announcement; menu: MenuLink[]; footer: FooterColumn[]; home: HomeSection[] };

export const DEFAULT_THEME: Theme = { brand: "#0f4c4a", accent: "#d4a017", background: "#f7f4ec", text: "#1f2933", radius: "rounded", font: "inter" };

/** What a product row on the home page can show. */
export const ROW_SOURCES = [
  { id: "new", label: "Newest products" },
  { id: "popular", label: "Popular (sales + views)" },
  { id: "services", label: "Services" },
  { id: "digital", label: "Digital products" },
  { id: "physical", label: "Physical products" },
  { id: "deals", label: "Discounted (deals)" },
  { id: "stores", label: "Top stores" },
  { id: "videos", label: "Store videos (Watch and shop)" },
] as const;

export function pick(text: Text5 | undefined, locale: string) {
  if (!text) return "";
  return (text as Record<string, string | undefined>)[locale]?.trim() || text.en?.trim() || Object.values(text).find((v) => v?.trim()) || "";
}

/** Only links inside Marzeneb, or https links. Blocks javascript: and //host tricks. */
export function safeHref(href: unknown): string | null {
  if (typeof href !== "string") return null;
  const h = href.trim();
  if (h.length === 0 || h.length > 300 || /\s/.test(h)) return null;
  if (h.startsWith("/") && !h.startsWith("//")) return h;
  if (/^https:\/\/[^/\s]+/i.test(h)) return h;
  return null;
}

// --- Colours -------------------------------------------------------------------
const hexToRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgbToHex = (rgb: number[]) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
export const isHex = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-fA-F]{6}$/.test(s);

/** 50…950 shades around a base colour (the base becomes the "700" shade for brand, "400" for accent). */
export function shades(base: string, anchor: 400 | 700): Record<number, string> {
  const rgb = hexToRgb(base);
  const white = [255, 255, 255], black = [0, 0, 0];
  const steps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
  const out: Record<number, string> = {};
  const ai = steps.indexOf(anchor);
  steps.forEach((s, i) => {
    if (i === ai) out[s] = base.toLowerCase();
    else if (i > ai) out[s] = rgbToHex(mix(rgb, black, ((i - ai) / (steps.length - ai)) * 0.75));
  });
  // Lighter steps: evenly from almost-white to the base
  for (let i = 0; i < ai; i++) out[steps[i]] = rgbToHex(mix(rgb, white, 0.94 - (i / ai) * 0.84));
  return out;
}

/** Relative luminance contrast ratio (WCAG). */
export function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = hexToRgb(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const FONT: Record<Theme["font"], string> = {
  inter: `"Inter", "Noto Sans Ethiopic", "Noto Sans Arabic", ui-sans-serif, system-ui, sans-serif`,
  system: `system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans Ethiopic", "Noto Sans Arabic", sans-serif`,
  noto: `"Noto Sans", "Noto Sans Ethiopic", "Noto Sans Arabic", ui-sans-serif, system-ui, sans-serif`,
};
const RADIUS: Record<Theme["radius"], Record<string, string>> = {
  rounded: {},
  soft: { "--radius-xl": "0.5rem", "--radius-2xl": "0.625rem", "--radius-3xl": "0.875rem" },
  square: { "--radius-lg": "0.125rem", "--radius-xl": "0.25rem", "--radius-2xl": "0.25rem", "--radius-3xl": "0.375rem" },
};

/** CSS that overrides the Tailwind colour variables. Empty when the theme is the default. */
export function themeCss(theme: Theme): string {
  const t = { ...DEFAULT_THEME, ...theme };
  if (JSON.stringify(t) === JSON.stringify(DEFAULT_THEME)) return "";
  const vars: Record<string, string> = {};
  if (t.brand !== DEFAULT_THEME.brand) for (const [k, v] of Object.entries(shades(t.brand, 700))) vars[`--color-brand-${k}`] = v;
  if (t.accent !== DEFAULT_THEME.accent) for (const [k, v] of Object.entries(shades(t.accent, 400))) if (k !== "950") vars[`--color-gold-${k}`] = v;
  if (t.background !== DEFAULT_THEME.background) vars["--color-cream"] = t.background;
  if (t.text !== DEFAULT_THEME.text) vars["--color-ink"] = t.text;
  if (t.font !== "inter") vars["--font-sans"] = FONT[t.font];
  Object.assign(vars, RADIUS[t.radius]);
  // Only safe characters can reach the page (colours, fonts, sizes)
  const body = Object.entries(vars).filter(([, v]) => /^[#a-zA-Z0-9 ,.\-"()]+$/.test(v)).map(([k, v]) => `${k}:${v}`).join(";");
  return body ? `:root{${body}}` : "";
}

// --- Checking what the Designer sends ------------------------------------------------
function text5(v: unknown, max = 80): Text5 {
  const out: Text5 = {};
  if (v && typeof v === "object") for (const l of LOCALES5) {
    const s = (v as Record<string, unknown>)[l];
    if (typeof s === "string" && s.trim()) out[l] = s.trim().slice(0, max).trim();
  }
  return out;
}

export function cleanDesign(raw: unknown): { design: Omit<SiteDesign, "logo_path">; errors: string[] } {
  const errors: string[] = [];
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const th = (r.theme ?? {}) as Record<string, unknown>;
  const theme: Theme = {
    brand: isHex(th.brand) ? th.brand : DEFAULT_THEME.brand,
    accent: isHex(th.accent) ? th.accent : DEFAULT_THEME.accent,
    background: isHex(th.background) ? th.background : DEFAULT_THEME.background,
    text: isHex(th.text) ? th.text : DEFAULT_THEME.text,
    radius: th.radius === "soft" || th.radius === "square" ? th.radius : "rounded",
    font: th.font === "system" || th.font === "noto" ? th.font : "inter",
  };
  if (contrast(theme.text, theme.background) < 4.5) errors.push("Text and background colours are too similar to read (contrast under 4.5 : 1).");
  if (contrast("#ffffff", theme.brand) < 4.5) errors.push("White text on the main colour would be hard to read. Choose a darker main colour.");
  if (contrast(theme.accent, "#1f2933") < 4.5) errors.push("Dark text on the accent colour would be hard to read. Choose a lighter accent colour.");

  const link = (v: unknown): MenuLink | null => {
    const o = (v ?? {}) as Record<string, unknown>;
    const href = safeHref(o.href);
    const label = text5(o.label, 40);
    return href && label.en ? { href, label } : null;
  };
  const menu = (Array.isArray(r.menu) ? r.menu : []).map(link).filter((x): x is MenuLink => x !== null).slice(0, 12);
  const footer = (Array.isArray(r.footer) ? r.footer : []).slice(0, 5).map((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    return { title: text5(o.title, 40), links: (Array.isArray(o.links) ? o.links : []).map(link).filter((x): x is MenuLink => x !== null).slice(0, 10) };
  }).filter((c) => c.title.en && c.links.length > 0);
  const sources = new Set<string>(ROW_SOURCES.map((s) => s.id));
  let slideshows = 0;
  const home = (Array.isArray(r.home) ? r.home : []).slice(0, 15).map((s): HomeSection | null => {
    const o = (s ?? {}) as Record<string, unknown>;
    if (o.type === "slideshow") return slideshows++ === 0 ? { type: "slideshow" } : null;
    if (o.type !== "row" || typeof o.source !== "string") return null;
    const ok = sources.has(o.source) || /^category:[a-z0-9-]{1,60}$/.test(o.source);
    const title = text5(o.title, 60);
    return ok && title.en ? { type: "row", source: o.source, title } : null;
  }).filter((x): x is HomeSection => x !== null);
  const a = (r.announcement ?? {}) as Record<string, unknown>;
  const announcement: Announcement = { enabled: a.enabled === true, href: safeHref(a.href), text: text5(a.text, 140) };
  if (announcement.enabled && !announcement.text.en) errors.push("Write the announcement in English at least (it is used when a language is missing).");
  return { design: { theme, announcement, menu, footer, home }, errors };
}

// --- Watch page layout ---------------------------------------------------------
export const WATCH_PARTS = [
  { id: "buy", label: "🛍️ Buy now items" },
  { id: "social", label: "🔗 Social media icons" },
  { id: "store", label: "🏪 Store name and logo" },
  { id: "title", label: "🔤 Video title" },
  { id: "caption", label: "📝 Caption" },
] as const;
export type WatchPart = (typeof WATCH_PARTS)[number]["id"];
export type WatchLayout = {
  order: WatchPart[];
  hidden: WatchPart[];
  actions: "side" | "bottom" | "hidden";
  buyColor: "gold" | "red" | "green" | "brand" | "white";
  buyLabel: Text5;
  itemSize: "chips" | "cards";
  overlay: "light" | "medium" | "dark";
};
export const DEFAULT_WATCH: WatchLayout = {
  order: ["buy", "social", "store", "title", "caption"], hidden: [], actions: "side", buyColor: "gold", buyLabel: {}, itemSize: "chips", overlay: "medium",
};

export function cleanWatch(raw: unknown): WatchLayout {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const ids = WATCH_PARTS.map((p) => p.id) as WatchPart[];
  const order = (Array.isArray(r.order) ? r.order : []).filter((p): p is WatchPart => ids.includes(p as WatchPart));
  const unique = [...new Set(order)];
  // Parts missing from the order go at the end, so nothing disappears by mistake
  ids.forEach((p) => !unique.includes(p) && unique.push(p));
  const pickOne = <T extends string>(v: unknown, allowed: readonly T[], fallback: T) => (allowed.includes(v as T) ? (v as T) : fallback);
  return {
    order: unique,
    hidden: [...new Set((Array.isArray(r.hidden) ? r.hidden : []).filter((p): p is WatchPart => ids.includes(p as WatchPart)))],
    actions: pickOne(r.actions, ["side", "bottom", "hidden"] as const, "side"),
    buyColor: pickOne(r.buyColor, ["gold", "red", "green", "brand", "white"] as const, "gold"),
    buyLabel: text5(r.buyLabel, 16),
    itemSize: pickOne(r.itemSize, ["chips", "cards"] as const, "chips"),
    overlay: pickOne(r.overlay, ["light", "medium", "dark"] as const, "medium"),
  };
}
