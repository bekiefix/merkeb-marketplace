// SIGN-IN / SIGN-UP SPEED LIMIT — stops robots from trying thousands of
// passwords or creating many fake accounts.
//
// It uses Cloudflare's rate limiter (the "AUTH_LIMITER" setting in
// wrangler.jsonc): about 10 tries per minute for the same internet address,
// and for the same email address when signing in.
// Supabase has its own limits too; this one stops attempts before they reach it.
// If AUTH_LIMITER is not set up, nothing is limited here (Supabase still is).
import { env } from "cloudflare:workers";
import { authLimitKeys, tooManyAttempts, type Limiter } from "./rate-limit";

export async function isAuthRateLimited(request: Request, action: "login" | "signup" | "reset", email?: string) {
  const limiter = (env as unknown as { AUTH_LIMITER?: Limiter }).AUTH_LIMITER;
  return tooManyAttempts(limiter, authLimitKeys(request, action, email));
}
