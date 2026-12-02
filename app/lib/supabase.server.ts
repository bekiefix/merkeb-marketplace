// Server-only Supabase helpers for Marzeneb.
// The ".server" in the file name tells React Router this code must NEVER
// be sent to the browser.
import { env } from "cloudflare:workers";
import {
  createServerClient,
  parseCookieHeader,
  serializeCookieHeader,
} from "@supabase/ssr";

type SupabaseEnv = {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
};

/** Reads the Supabase settings from .dev.vars (local) or Cloudflare (deployed). */
export function getSupabaseConfig() {
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = env as unknown as SupabaseEnv;

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    throw new Error(
      "Supabase is not configured. Add SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY to .dev.vars, then restart npm run dev.",
    );
  }
  if (SUPABASE_PUBLISHABLE_KEY.startsWith("sb_secret_")) {
    // Safety net: the secret key must never be used by the website.
    throw new Error("SUPABASE_PUBLISHABLE_KEY contains a SECRET key. Replace it with the publishable key.");
  }

  return { url: SUPABASE_URL, publishableKey: SUPABASE_PUBLISHABLE_KEY };
}

/**
 * Creates a Supabase client for ONE request.
 * Login sessions are stored in secure cookies. Any cookies Supabase wants to
 * set are collected in `headers`, which loaders/actions must return.
 */
export function createSupabaseServerClient(request: Request) {
  const { url, publishableKey } = getSupabaseConfig();
  const headers = new Headers();

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return parseCookieHeader(request.headers.get("Cookie") ?? "").map(({ name, value }) => ({
          name,
          value: value ?? "",
        }));
      },
      setAll(cookiesToSet, cacheHeaders) {
        for (const { name, value, options } of cookiesToSet) {
          headers.append("Set-Cookie", serializeCookieHeader(name, value, options));
        }
        // Stops CDNs from caching one user's login for another user.
        for (const [key, value] of Object.entries(cacheHeaders)) {
          headers.set(key, value);
        }
      },
    },
  });

  return { supabase, headers };
}
