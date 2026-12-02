// Server-only part of "Continue with Google": reads the Google settings and
// swaps Google's one-time code for an ID token. See google-auth.ts for the steps.
import { env } from "cloudflare:workers";
import { googleCallbackUrl } from "./google-auth";

type GoogleEnv = { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string };

/** From .dev.vars (local) or Cloudflare secrets (live). null = not set up yet. */
export function getGoogleConfig() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } =
    env as unknown as GoogleEnv;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    console.error(
      "Google sign-in is not configured: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
    );
    return null;
  }
  return {
    clientId: GOOGLE_CLIENT_ID.trim(),
    clientSecret: GOOGLE_CLIENT_SECRET.trim(),
  };
}

/** Returns Google's ID token, or null if Google refused the code. */
export async function exchangeGoogleCode(code: string, origin: string) {
  const config = getGoogleConfig();
  if (!config) return null;
  let response: Response;
  try {
    response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: googleCallbackUrl(origin),
        grant_type: "authorization_code",
      }),
    });
  } catch {
    console.error("Could not reach Google to finish sign-in");
    return null;
  }
  if (!response.ok) {
    // Logged without the code or secret
    console.error("Google code exchange failed with status", response.status);
    return null;
  }
  const body = (await response.json().catch(() => ({}))) as {
    id_token?: string;
  };
  return typeof body.id_token === "string" ? body.id_token : null;
}
