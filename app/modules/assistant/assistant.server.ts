// Runs one assistant answer: checks limits (database), asks Claude, runs the
// product/store search tools on Marzeneb's own catalog, records the cost.
// The Anthropic key lives only in Cloudflare secrets (ANTHROPIC_API_KEY).
import { env } from "cloudflare:workers";
import { isbot } from "isbot";
import type { SupabaseClient } from "@supabase/supabase-js";
import { askClaude, ClaudeError, systemPrompt, TOOLS, type AssistantLink, type ChatTurn } from "./claude";
import { getServerSecret, serverClient } from "../payments/gateways.server";
import { searchListings, type SearchFilters } from "../catalog/search.server";
import { profileImageUrl } from "../profiles/photos.server";
import { formatMoney } from "../../lib/money";
import { ethiopianToday } from "../analytics/analytics";

export function getAnthropicKey() {
  const k = (env as unknown as { ANTHROPIC_API_KEY?: string }).ANTHROPIC_API_KEY?.trim();
  return k && k.length > 20 ? k : null;
}

async function sha256Hex(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Who is asking: the user id, or for visitors a code that changes every day (no IP stored). */
async function askerKey(request: Request, userId: string | null) {
  if (userId) return userId;
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  const ua = request.headers.get("User-Agent") ?? "";
  return (await sha256Hex(`assistant|${ethiopianToday()}|${ip}|${ua}`)).slice(0, 32);
}

export type AssistantReply =
  | { ok: true; text: string; links: AssistantLink[]; remaining: number }
  | { ok: false; reason: "off" | "limit" | "budget" | "busy" | "setup" | "bot" | "empty"; signedIn?: boolean };

export async function answer(request: Request, supabase: SupabaseClient, userId: string | null, history: ChatTurn[], locale: string, page: string): Promise<AssistantReply> {
  if (isbot(request.headers.get("User-Agent") ?? "")) return { ok: false, reason: "bot" };
  if (history.length === 0) return { ok: false, reason: "empty" };
  const key = getAnthropicKey();
  const secret = getServerSecret();
  if (!key || !secret) return { ok: false, reason: "setup" };

  const db = serverClient();
  const { data: gate, error } = await db.rpc("assistant_check", { server_secret: secret, who: await askerKey(request, userId), signed_in: Boolean(userId) });
  if (error) return { ok: false, reason: "setup" };
  const g = gate as { allowed: boolean; reason?: "off" | "limit" | "budget"; remaining?: number; model?: string; knowledge?: string };
  if (!g.allowed) return { ok: false, reason: g.reason ?? "off", signedIn: Boolean(userId) };

  const origin = new URL(request.url).origin;
  try {
    const result = await askClaude({
      apiKey: key,
      model: g.model ?? "claude-haiku-5-5",
      system: systemPrompt(locale, g.knowledge ?? "", Boolean(userId), page),
      history,
      tools: TOOLS,
      runTool: (name, input) => runTool(supabase, origin, name, input),
    });
    await db.rpc("assistant_record", { server_secret: secret, input_tokens: result.inputTokens, output_tokens: result.outputTokens });
    if (!result.text) return { ok: false, reason: "busy" };
    return { ok: true, text: result.text, links: result.links, remaining: g.remaining ?? 0 };
  } catch (err) {
    console.error("assistant failed", err instanceof ClaudeError ? `${err.status} ${err.message}` : err);
    return { ok: false, reason: "busy" };
  }
}

async function runTool(supabase: SupabaseClient, origin: string, name: string, input: Record<string, unknown>) {
  const text = (v: unknown, max = 100) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  if (name === "search_products") {
    const dept = text(input.department);
    const max = typeof input.max_price_birr === "number" && input.max_price_birr > 0 ? String(Math.round(input.max_price_birr)) : "";
    const filters: SearchFilters = {
      q: text(input.query), d: dept === "physical" || dept === "digital" || dept === "service" ? dept : "",
      c: "", min: "", max, cond: "", city: text(input.city, 60), sort: "relevance",
    };
    const { cards, total } = await searchListings(supabase, filters);
    const top = cards.slice(0, 5);
    const links: AssistantLink[] = top.map((c) => {
      if (c.kind === "product") {
        const p = c.product;
        return { title: p.title, url: p.href ?? "/", subtitle: `${formatMoney(p.price)} · ${p.store.name}`, image: p.imageUrl ?? null };
      }
      const s = c.service;
      return { title: s.title, url: s.href ?? "/", subtitle: `from ${formatMoney(s.startingPrice)} · ${s.seller.name}`, image: null };
    });
    const searchUrl = `/search?q=${encodeURIComponent(filters.q)}${filters.d ? `&d=${filters.d}` : ""}`;
    if (top.length === 0) return { text: `No listings found for "${filters.q}". Suggest other words, or browsing ${searchUrl}.`, links: [] };
    return {
      text: JSON.stringify({ total_matches: total, all_results_link: searchUrl, listings: links.map((l) => ({ title: l.title, details: l.subtitle, link: l.url })) }),
      links,
    };
  }
  if (name === "find_stores") {
    const q = text(input.query, 60).replace(/[%_,()]/g, " ");
    const city = text(input.city, 60).replace(/[%_,()]/g, " ");
    let query = supabase.from("stores").select("name, slug, city, tagline, review_count, rating_sum, logo_path, verification_status").eq("status", "active");
    if (q) query = query.or(`name.ilike.%${q}%,tagline.ilike.%${q}%,description.ilike.%${q}%`);
    if (city) query = query.ilike("city", `%${city}%`);
    const { data } = await query.order("review_count", { ascending: false }).limit(5);
    const rows = (data as { name: string; slug: string; city: string | null; tagline: string | null; review_count: number; rating_sum: number; logo_path: string | null; verification_status: string }[] | null) ?? [];
    const links: AssistantLink[] = rows.map((s) => ({
      title: `${s.name}${s.verification_status === "verified" ? " ✓" : ""}`,
      url: `/store/${s.slug}`,
      subtitle: [s.city, s.review_count > 0 ? `★ ${(s.rating_sum / s.review_count).toFixed(1)} (${s.review_count})` : null, s.tagline].filter(Boolean).join(" · "),
      image: profileImageUrl(s.logo_path),
    }));
    if (rows.length === 0) return { text: `No stores found for "${q}".`, links: [] };
    return { text: JSON.stringify(links.map((l) => ({ store: l.title, details: l.subtitle, link: l.url }))), links };
  }
  void origin;
  return { text: "Unknown tool.", links: [] };
}
