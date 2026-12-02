// "Continue with Google" — sends the visitor to Google. Google sends them back
// to /auth/callback on OUR website (see app/lib/google-auth.ts).
import { redirect } from "react-router";
import type { Route } from "./+types/auth.google";
import { safeRedirectPath } from "../modules/auth/validation";
import { isAuthRateLimited } from "../lib/rate-limit.server";
import { getGoogleConfig } from "../lib/google-auth.server";
import { buildGoogleAuthUrl, googleFlowCookie, randomToken, sha256Hex } from "../lib/google-auth";

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const next = safeRedirectPath(url.searchParams.get("next"));

  if (await isAuthRateLimited(request, "login")) throw redirect("/login?error=rate");

  const config = getGoogleConfig();
  if (!config) throw redirect("/login?error=google");

  const state = randomToken();
  const nonce = randomToken();
  const target = buildGoogleAuthUrl({
    clientId: config.clientId,
    origin: url.origin,
    state,
    hashedNonce: await sha256Hex(nonce),
  });

  const headers = new Headers({ "Set-Cookie": googleFlowCookie({ state, nonce, next }, request) });
  throw redirect(target, { headers });
}
