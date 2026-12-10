// Rate-limit helpers without Cloudflare-only imports (so they can be tested).
// The part that reads the Cloudflare setting is in rate-limit.server.ts.

export type Limiter = { limit(options: { key: string }): Promise<{ success: boolean }> };

/** true = too many attempts. Every key is counted; one over the limit is enough. */
export async function tooManyAttempts(limiter: Limiter | undefined, keys: string[]) {
  if (!limiter) return false;
  const results = await Promise.all(keys.map((key) => limiter.limit({ key }).catch(() => ({ success: true }))));
  return results.some((r) => !r.success);
}

function visitorAddress(request: Request) {
  // Set by Cloudflare; visitors can't fake it on the live site.
  return request.headers.get("CF-Connecting-IP") ?? "local";
}

export function authLimitKeys(request: Request, action: "login" | "signup" | "reset", email?: string) {
  const keys = [`${action}:ip:${visitorAddress(request)}`];
  if ((action === "login" || action === "reset") && email) keys.push(`${action}:email:${email.toLowerCase()}`);
  return keys;
}
