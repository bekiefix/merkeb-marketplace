// "Continue with Google" — sends the visitor to Google (through Supabase).
// Google then sends them back to /auth/callback.
import { redirect } from "react-router";
import type { Route } from "./+types/auth.google";
import { createSupabaseServerClient } from "../lib/supabase.server";
import { safeRedirectPath } from "../modules/auth/validation";
import { isAuthRateLimited } from "../lib/rate-limit.server";

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const next = safeRedirectPath(url.searchParams.get("next"));

  if (await isAuthRateLimited(request, "login")) {
    throw redirect("/login?error=rate");
  }

  const { supabase, headers } = createSupabaseServerClient(request);
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${url.origin}/auth/callback?next=${encodeURIComponent(next)}`,
      queryParams: { prompt: "select_account" }, // let people pick which Google account
    },
  });

  if (error || !data.url) throw redirect("/login?error=google", { headers });
  // The headers carry a short-lived security cookie (PKCE) needed when Google sends the person back.
  throw redirect(data.url, { headers });
}
