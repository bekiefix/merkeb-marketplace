// "Continue with Facebook" — Supabase's Facebook sign-in.
// It is on only when Facebook is switched on in Supabase (Authentication →
// Sign In / Providers → Facebook); the button hides itself otherwise.
import { getSupabaseConfig } from "./supabase.server";

let cached: { on: boolean; at: number } | null = null;

export async function facebookLoginEnabled(fetcher: typeof fetch = fetch): Promise<boolean> {
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.on;
  let on = false;
  try {
    const { url, publishableKey } = getSupabaseConfig();
    const res = await fetcher(`${url}/auth/v1/settings`, { headers: { apikey: publishableKey }, signal: AbortSignal.timeout(3000) });
    if (res.ok) on = !!((await res.json()) as { external?: { facebook?: boolean } }).external?.facebook;
  } catch {
    on = false;
  }
  cached = { on, at: Date.now() };
  return on;
}
