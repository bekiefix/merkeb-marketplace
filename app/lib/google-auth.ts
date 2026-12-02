// "Continue with Google" — done through OUR website, so Google's account
// chooser says "to continue to <your Marzeneb address>" (not supabase.co).
//
// How it works:
//  1. /auth/google sends the visitor to Google with two random values:
//     - state: proves the answer that comes back belongs to THIS visitor
//     - nonce: sealed inside Google's ID token, checked by Supabase
//     Both are kept for 10 minutes in a private cookie (marzeneb_google).
//  2. Google sends the visitor back to /auth/callback with a one-time code.
//  3. Our server swaps the code for Google's ID token (using the client
//     secret, which never leaves the server) and gives the token to Supabase
//     (signInWithIdToken). Supabase checks it and signs the person in.
//
// This file has no Cloudflare-only imports, so it can be tested.

export const GOOGLE_COOKIE = "marzeneb_google";
const TEN_MINUTES = 10 * 60;

/** Random value, safe to use in addresses and cookies (base64url). */
export function randomToken(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** SHA-256 as lowercase hex (Google receives the hashed nonce, Supabase the original). */
export async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function googleCallbackUrl(origin: string) {
  return `${origin}/auth/callback`;
}

export function buildGoogleAuthUrl(options: { clientId: string; origin: string; state: string; hashedNonce: string }) {
  const params = new URLSearchParams({
    client_id: options.clientId,
    redirect_uri: googleCallbackUrl(options.origin),
    response_type: "code",
    scope: "openid email profile",
    state: options.state,
    nonce: options.hashedNonce,
    prompt: "select_account", // let people pick which Google account
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

// ---- The short-lived private cookie -----------------------------------------

export type GoogleFlow = { state: string; nonce: string; next: string };
const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;

export function googleFlowCookie(flow: GoogleFlow, request: Request) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const value = [flow.state, flow.nonce, encodeURIComponent(flow.next)].join(".");
  return `${GOOGLE_COOKIE}=${value}; Max-Age=${TEN_MINUTES}; Path=/auth; HttpOnly; SameSite=Lax${secure}`;
}

export function clearGoogleFlowCookie() {
  return `${GOOGLE_COOKIE}=; Max-Age=0; Path=/auth; HttpOnly; SameSite=Lax`;
}

export function readGoogleFlow(request: Request): GoogleFlow | null {
  const cookie = request.headers.get("Cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${GOOGLE_COOKIE}=([^;]+)`));
  if (!match) return null;
  const [state, nonce, next] = match[1].split(".");
  if (!TOKEN.test(state ?? "") || !TOKEN.test(nonce ?? "")) return null;
  try {
    return { state, nonce, next: decodeURIComponent(next ?? "") };
  } catch {
    return null;
  }
}

/** The "state" Google sends back must be exactly the one we gave this visitor. */
export function stateMatches(saved: string, received: string | null) {
  if (!received || saved.length !== received.length) return false;
  let diff = 0;
  for (let i = 0; i < saved.length; i++) diff |= saved.charCodeAt(i) ^ received.charCodeAt(i);
  return diff === 0;
}
