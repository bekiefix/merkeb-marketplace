// Local / Global market (server-only). Read for every page by the root loader,
// cached for a minute per server instance.
import { createClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "../../lib/supabase.server";
import { getGatewayKeys, getServerSecret } from "../payments/gateways.server";
import { COUNTRY, DEFAULT_MARKET, resolveMarket, type Market, type MarketInfo } from "./market";

let cached: { info: MarketInfo; at: number } | null = null;

export function forgetMarketCache() {
  cached = null;
}

export async function getMarketInfo(): Promise<MarketInfo> {
  if (cached && Date.now() - cached.at < 60_000) return cached.info;
  let info = DEFAULT_MARKET;
  try {
    const { url, publishableKey } = getSupabaseConfig();
    const client = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await client.rpc("market_info");
    const row = (data as { mode: string; open_countries: string[]; live_gateways: string[]; rates: Record<string, number | string> }[] | null)?.[0];
    if (!error && row) {
      info = {
        mode: row.mode === "global" ? "global" : "local",
        openCountries: row.open_countries ?? ["ET"],
        liveGateways: row.live_gateways ?? [],
        rates: Object.fromEntries(Object.entries(row.rates ?? {}).map(([k, v]) => [k, Number(v)])),
      };
    }
  } catch {
    // before migration 0046, or the database is unreachable: Local (Ethiopia)
  }
  cached = { info, at: Date.now() };
  return info;
}

/** Live gateways whose keys are really set here (Cloudflare secrets), plus the payment server secret. */
export function readyGateways(info: MarketInfo): string[] {
  if (!getServerSecret()) return [];
  const keys = getGatewayKeys() as Record<string, unknown>;
  return info.liveGateways.filter((g) => !!keys[g]);
}

export const COUNTRY_COOKIE = "mz_country";

/** The visitor's choice (footer) wins; otherwise Cloudflare's guess; otherwise Ethiopia. */
export function detectCountry(request: Request): { country: string; chosen: boolean } {
  const picked = new RegExp(`(?:^|;\\s*)${COUNTRY_COOKIE}=([A-Z]{2})`).exec(request.headers.get("Cookie") ?? "")?.[1];
  if (picked) return { country: picked, chosen: true };
  const cf = (request.headers.get("CF-IPCountry") ?? "").toUpperCase();
  return { country: COUNTRY.test(cf) && cf !== "XX" && cf !== "T1" ? cf : "ET", chosen: false };
}

export async function getMarket(request: Request): Promise<Market> {
  const info = await getMarketInfo();
  const { country, chosen } = detectCountry(request);
  return resolveMarket(info, country, chosen, readyGateways(info));
}
