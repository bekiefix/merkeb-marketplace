// Google (through Supabase) sends the person back here after they agree.
import { redirect } from "react-router";
import type { Route } from "./+types/auth.callback";
import { createSupabaseServerClient } from "../lib/supabase.server";
import { safeRedirectPath } from "../modules/auth/validation";
import { getLocale, localeCookieHeader } from "../modules/i18n/locale.server";
import { isLocale } from "../i18n/locales";
import { clearRefCookieHeader, readRefCookie } from "../modules/referrals/referrals.server";

const NEW_ACCOUNT_MINUTES = 10;

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const next = safeRedirectPath(url.searchParams.get("next"));
  const code = url.searchParams.get("code");

  const { supabase, headers } = createSupabaseServerClient(request);

  // No code = the person pressed "Cancel" at Google, or the link is old.
  if (!code) throw redirect("/login?error=google", { headers });
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) throw redirect("/login?error=google", { headers });

  const user = data.user;
  const isNew = Date.now() - new Date(user.created_at).getTime() < NEW_ACCOUNT_MINUTES * 60_000;

  if (isNew) {
    // Keep the language they were using on the site
    await supabase.from("profiles").update({ preferred_language: getLocale(request) }).eq("id", user.id);
    // Link to the friend who invited them (if they came through an invite link)
    const invite = readRefCookie(request);
    if (invite) {
      await supabase.rpc("claim_referral", { invite_code: invite });
      headers.append("Set-Cookie", clearRefCookieHeader());
    }
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("preferred_language, adult_confirmed_at")
    .eq("id", user.id)
    .maybeSingle();
  if (isLocale(profile?.preferred_language)) headers.append("Set-Cookie", localeCookieHeader(profile.preferred_language, request));

  // First time with Google: confirm 18+ (the sign-up form asks this for email accounts)
  if (!profile?.adult_confirmed_at) {
    throw redirect(`/welcome?next=${encodeURIComponent(next)}`, { headers });
  }
  throw redirect(next, { headers });
}
