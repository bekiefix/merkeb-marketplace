// Is this site in TEST mode (simulated payments)? Read for every page by the
// root loader, so it is cached for a minute per server instance.
import { createClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "../../lib/supabase.server";

let cached: { testMode: boolean; at: number } | null = null;

export async function getTestMode(): Promise<boolean> {
  if (cached && Date.now() - cached.at < 60_000) return cached.testMode;
  try {
    const { url, publishableKey } = getSupabaseConfig();
    const client = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data } = await client.rpc("payment_settings");
    const row = (data as { test_payments_enabled?: boolean }[] | null)?.[0];
    cached = { testMode: row?.test_payments_enabled === true, at: Date.now() };
  } catch {
    cached = { testMode: false, at: Date.now() };
  }
  return cached.testMode;
}
