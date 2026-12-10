// Store social media links. Only the username (or number, or website address)
// is saved; the link is always built here, so it can only go to the real network.

export const NETWORKS = [
  { id: "tiktok", name: "TikTok", icon: "🎵", color: "bg-black text-white", placeholder: "abebe.phones", help: "Your TikTok username (or paste your profile link)" },
  { id: "instagram", name: "Instagram", icon: "📸", color: "bg-gradient-to-br from-amber-400 via-pink-500 to-purple-600 text-white", placeholder: "abebe_phones", help: "Your Instagram username" },
  { id: "facebook", name: "Facebook", icon: "👥", color: "bg-[#1877f2] text-white", placeholder: "abebephones", help: "Your page name from facebook.com/… (or paste the link)" },
  { id: "telegram", name: "Telegram", icon: "✈️", color: "bg-[#229ed9] text-white", placeholder: "abebephones", help: "Your Telegram username or channel (t.me/…)" },
  { id: "youtube", name: "YouTube", icon: "▶️", color: "bg-[#ff0000] text-white", placeholder: "@abebephones", help: "Your channel handle, like @abebephones (or paste the link)" },
  { id: "whatsapp", name: "WhatsApp", icon: "💬", color: "bg-[#25d366] text-white", placeholder: "0911 22 33 44", help: "Phone number for WhatsApp chats (Ethiopian numbers can start with 09)" },
  { id: "x", name: "X (Twitter)", icon: "✖️", color: "bg-neutral-900 text-white", placeholder: "abebe_ph", help: "Your X username" },
  { id: "linkedin", name: "LinkedIn", icon: "💼", color: "bg-[#0a66c2] text-white", placeholder: "company/abebe-phones", help: "Paste your LinkedIn page or profile link" },
  { id: "website", name: "Website", icon: "🌐", color: "bg-brand-700 text-white", placeholder: "https://abebe.et", help: "Your own website (must start with https://)" },
] as const;

type BuiltinNetwork = (typeof NETWORKS)[number]["id"];
/** A built-in id (tiktok, …) or one the Designer added (threads, …). */
export type Network = string;
export type SocialLink = { network: Network; handle: string };
export const NETWORK_IDS = NETWORKS.map((n) => n.id) as Network[];
const isBuiltin = (id: string): id is BuiltinNetwork => (NETWORK_IDS as string[]).includes(id);

/** A network as the Designer set it up (from the social_networks table). */
export type NetworkDef = {
  id: string;
  name: string;
  builtin: boolean;
  enabled: boolean;
  sort: number;
  iconUrl: string | null;
  bg: string | null;
  /** custom networks: https://…{handle}… */
  template: string | null;
  prefix: "" | "@";
  placeholder: string;
  help: string;
};

/** The built-in list (used before migration 0047, and for anything not set). */
export const DEFAULT_NETWORKS: NetworkDef[] = NETWORKS.map((n, i) => ({
  id: n.id, name: n.name, builtin: true, enabled: true, sort: (i + 1) * 10, iconUrl: null, bg: null, template: null, prefix: "",
  placeholder: n.placeholder, help: n.help,
}));

export function networkInfo(id: Network, defs: NetworkDef[] = DEFAULT_NETWORKS) {
  const def = defs.find((d) => d.id === id) ?? DEFAULT_NETWORKS.find((d) => d.id === id);
  const builtin = NETWORKS.find((n) => n.id === id);
  return {
    id, name: def?.name ?? builtin?.name ?? id,
    icon: builtin?.icon ?? (def?.name ?? id).slice(0, 1).toUpperCase(),
    color: builtin?.color ?? "bg-slate-700 text-white",
    def: def ?? null,
  };
}

/** Custom networks: the username rule (same as the database). */
export const CUSTOM_HANDLE = /^[A-Za-z0-9_.-]{1,60}$/;
/** Custom networks: the link pattern rule (same as the database). */
export const TEMPLATE = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\/[^\s<>"{}]*\{handle\}[^\s<>"{}]*$/;
export const NETWORK_ID = /^[a-z][a-z0-9_]{0,19}$/;

const RULES: Record<BuiltinNetwork, RegExp> = {
  tiktok: /^[A-Za-z0-9_.]{2,24}$/,
  instagram: /^[A-Za-z0-9_.]{1,30}$/,
  facebook: /^[A-Za-z0-9.]{5,50}$|^profile\.php\?id=[0-9]{5,20}$/,
  telegram: /^[A-Za-z][A-Za-z0-9_]{4,31}$/,
  youtube: /^@[A-Za-z0-9_.-]{3,30}$|^channel\/UC[A-Za-z0-9_-]{22}$/,
  whatsapp: /^[1-9][0-9]{8,14}$/,
  x: /^[A-Za-z0-9_]{1,15}$/,
  linkedin: /^(in|company)\/[A-Za-z0-9_-]{2,100}$/,
  website: /^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(\/[^\s<>"]{0,200})?$/,
};

function asUrl(s: string): URL | null {
  try {
    return new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
}
const path = (u: URL) => u.pathname.split("/").filter(Boolean);

/** Turns what the seller typed or pasted into the saved form. Returns null when it can't be used. */
export function normalizeHandle(network: Network, input: string, def?: NetworkDef | null): string | null {
  let s = input.trim();
  if (!s) return "";
  if (!isBuiltin(network)) {
    // Custom network: a pasted profile link → the part where {handle} goes
    const tpl = def?.template;
    const u = /[./]/.test(s) ? asUrl(s) : null;
    if (u && tpl) {
      const want = asUrl(tpl.replace("{handle}", "HANDLE"));
      if (want && u.hostname.replace(/^www\./, "") === want.hostname.replace(/^www\./, "")) {
        const before = tpl.split("{handle}")[0].replace(/^https:\/\/[^/]+/, "");
        const rest = decodeURIComponent(u.pathname + u.search).replace(before, "");
        s = rest.split(/[/?#&]/).filter(Boolean)[0] ?? "";
      }
    }
    s = s.replace(/^@/, "");
    return CUSTOM_HANDLE.test(s) ? s : null;
  }
  const host = (re: RegExp) => /[./]/.test(s) && re.test(asUrl(s)?.hostname.replace(/^(www|m|mobile|web)\./i, "") ?? "");
  switch (network) {
    case "tiktok":
      if (host(/^tiktok\.com$/i)) s = path(asUrl(s)!)[0] ?? "";
      s = s.replace(/^@/, "");
      break;
    case "instagram":
      if (host(/^instagram\.com$/i)) s = path(asUrl(s)!)[0] ?? "";
      s = s.replace(/^@/, "");
      break;
    case "facebook":
      if (host(/^(facebook|fb)\.com$/i)) {
        const u = asUrl(s)!;
        const id = u.searchParams.get("id");
        s = path(u)[0] === "profile.php" && id ? `profile.php?id=${id}` : path(u)[0] ?? "";
      }
      break;
    case "telegram":
      if (host(/^(t\.me|telegram\.me)$/i)) s = path(asUrl(s)!)[0] ?? "";
      s = s.replace(/^@/, "");
      break;
    case "youtube":
      if (host(/^youtube\.com$/i)) {
        const p = path(asUrl(s)!);
        s = p[0] === "channel" && p[1] ? `channel/${p[1]}` : p[0] ?? "";
      }
      if (!s.startsWith("@") && !s.startsWith("channel/")) s = `@${s}`;
      break;
    case "whatsapp": {
      if (host(/^(wa\.me|api\.whatsapp\.com)$/i)) {
        const u = asUrl(s)!;
        s = u.searchParams.get("phone") ?? path(u)[0] ?? "";
      }
      s = s.replace(/[\s()+-]/g, "");
      if (/^0[79][0-9]{8}$/.test(s)) s = `251${s.slice(1)}`; // Ethiopian 09… / 07…
      if (/^[79][0-9]{8}$/.test(s)) s = `251${s}`;
      break;
    }
    case "x":
      if (host(/^(x|twitter)\.com$/i)) s = path(asUrl(s)!)[0] ?? "";
      s = s.replace(/^@/, "");
      break;
    case "linkedin":
      if (host(/^linkedin\.com$/i)) {
        const p = path(asUrl(s)!);
        s = p[0] && p[1] ? `${p[0]}/${p[1]}` : "";
      }
      break;
    case "website": {
      const u = asUrl(s);
      s = u && u.protocol === "https:" ? u.href.replace(/\/$/, "") : s;
      break;
    }
  }
  return RULES[network].test(s) ? s : null;
}

/** The address a buyer is sent to ("" when a custom network has no pattern). */
export function linkFor(network: Network, handle: string, def?: NetworkDef | null): string {
  if (!isBuiltin(network)) {
    return def?.template && TEMPLATE.test(def.template) && CUSTOM_HANDLE.test(handle) ? def.template.replace("{handle}", encodeURIComponent(handle)) : "";
  }
  switch (network) {
    case "tiktok": return `https://www.tiktok.com/@${handle}`;
    case "instagram": return `https://www.instagram.com/${handle}/`;
    case "facebook": return `https://www.facebook.com/${handle}`;
    case "telegram": return `https://t.me/${handle}`;
    case "youtube": return `https://www.youtube.com/${handle}`;
    case "whatsapp": return `https://wa.me/${handle}`;
    case "x": return `https://x.com/${handle}`;
    case "linkedin": return `https://www.linkedin.com/${handle}`;
    case "website": return handle;
  }
}

/** What buyers read next to the icon. */
export function displayHandle(network: Network, handle: string, def?: NetworkDef | null): string {
  if (!isBuiltin(network)) return `${def?.prefix ?? ""}${handle}`;
  switch (network) {
    case "tiktok": case "instagram": case "telegram": case "x": return `@${handle}`;
    case "youtube": return handle.startsWith("@") ? handle : "YouTube";
    case "facebook": return handle.startsWith("profile.php") ? "Facebook" : handle;
    case "whatsapp": return `+${handle}`;
    case "linkedin": return handle.split("/")[1] ?? handle;
    case "website": return handle.replace(/^https:\/\//, "").replace(/\/$/, "");
  }
}

/**
 * Puts links in the Designer's order and drops hidden or unknown networks.
 * Without the list (server code), built-ins come first in the usual order.
 */
export function sortLinks(links: { network: string; handle: string }[], defs?: NetworkDef[]): SocialLink[] {
  if (!defs) {
    const rank = (id: string) => (isBuiltin(id) ? NETWORK_IDS.indexOf(id) : 100);
    return [...links].filter((l) => NETWORK_ID.test(l.network)).sort((a, b) => rank(a.network) - rank(b.network) || a.network.localeCompare(b.network))
      .map((l) => ({ network: l.network, handle: l.handle }));
  }
  const shown = defs.filter((d) => d.enabled).sort((a, b) => a.sort - b.sort);
  return shown.flatMap((d) => links.filter((l) => l.network === d.id).map((l) => ({ network: d.id, handle: l.handle })));
}
