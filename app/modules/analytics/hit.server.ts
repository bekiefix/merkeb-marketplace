// Records one page view. Privacy: no cookies, and the IP address is never
// stored — it is mixed with the browser name, today's date and a secret into
// a code that changes every day, so a person can't be followed across days.
import { env } from "cloudflare:workers";
import { isbot } from "isbot";
import { classifyDevice, classifySource, ethiopianToday } from "./analytics";
import { getSiteUrl, publicClient } from "../seo/seo.server";

async function sha256Hex(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function recordHit(request: Request, body: { p?: unknown; r?: unknown; e?: unknown; u?: unknown }) {
  const ua = request.headers.get("User-Agent") ?? "";
  if (!ua || isbot(ua)) return;
  const path = typeof body.p === "string" ? body.p.slice(0, 200) : "";
  if (!path.startsWith("/")) return;
  const ip = request.headers.get("CF-Connecting-IP") ?? request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ?? "local";
  const salt = (env as unknown as { ANALYTICS_SALT?: string; SUPABASE_URL?: string }).ANALYTICS_SALT ?? `marzeneb:${(env as unknown as { SUPABASE_URL?: string }).SUPABASE_URL ?? ""}`;
  const visitor = (await sha256Hex(`${salt}|${ethiopianToday()}|${ip}|${ua}`)).slice(0, 32);
  const entry = body.e === true;
  const ownHost = new URL(getSiteUrl(request)).hostname;
  let source: string | null = null;
  if (entry) {
    const s = classifySource(typeof body.r === "string" ? body.r : null, typeof body.u === "string" ? body.u : null, ownHost);
    source = s === "internal" ? "direct" : s;
  }
  const cf = (request as unknown as { cf?: { country?: string } }).cf;
  const country = cf?.country ?? request.headers.get("CF-IPCountry") ?? null;
  await publicClient()
    .rpc("record_page_view", { p_visitor: visitor, p_path: path, p_entry: entry, p_source: source, p_device: classifyDevice(ua), p_country: country })
    .then(({ error }) => { if (error) console.error("page view not recorded", error.message); });
}
