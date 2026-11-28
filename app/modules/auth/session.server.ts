// Who is signed in? Server-only helpers.
import { redirect } from "react-router";
import { createSupabaseServerClient } from "../../lib/supabase.server";

export type SessionUser = { id: string; email: string | null };

/** Returns the signed-in user (or null) plus the Supabase client and cookie headers. */
export async function getSessionUser(request: Request) {
  const { supabase, headers } = createSupabaseServerClient(request);
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  const user: SessionUser | null = claims?.sub
    ? { id: claims.sub, email: typeof claims.email === "string" ? claims.email : null }
    : null;
  return { user, supabase, headers };
}

/** Use in loaders/actions of pages that need a signed-in user. */
export async function requireUser(request: Request) {
  const session = await getSessionUser(request);
  if (!session.user) {
    const url = new URL(request.url);
    throw redirect(`/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`, {
      headers: session.headers,
    });
  }
  return session as typeof session & { user: SessionUser };
}
