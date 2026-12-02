// Google sends the person back here (to OUR website) after they choose an account.
// We swap Google's one-time code for an ID token and give it to Supabase.
import { redirect } from "react-router";
import type { Route } from "./+types/auth.callback";
import { createSupabaseServerClient } from "../lib/supabase.server";
import { safeRedirectPath } from "../modules/auth/validation";
import { getLocale, localeCookieHeader } from "../modules/i18n/locale.server";
import { isLocale } from "../i18n/locales";
import { clearRefCookieHeader, readRefCookie } from "../modules/referrals/referrals.server";
import { clearGoogleFlowCookie, readGoogleFlow, stateMatches } from "../lib/google-auth";
import { exchangeGoogleCode } from "../lib/google-auth.server";

const NEW_ACCOUNT_MINUTES = 10;

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const flow = readGoogleFlow(request);
  const code = url.searchParams.get("code");

  const { supabase, headers } = createSupabaseServerClient(request);
  headers.append("Set-Cookie", clearGoogleFlowCookie()); // the 10-minute cookie is used once
  const failed = () => redirect("/login?error=google", { headers });

  // No code = "Cancel" at Google. No cookie / wrong state = old, copied or forged link.
  if (!code || !flow || !stateMatches(flow.state, url.searchParams.get("state"))) throw failed();

  const idToken = await exchangeGoogleCode(code, url.origin);
  if (!idToken) throw failed();

  // Supabase checks Google's signature, our Client ID and the nonce, then signs the person in.
  const { data, error } = await supabase.auth.signInWithIdToken({ provider: "google", token: idToken, nonce: flow.nonce });
  if (error || !data.user) throw failed();

  const next = safeRedirectPath(flow.next);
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
