// Who is signed in? Server-only helpers.
import { profileImageUrl } from "../profiles/photos.server";
import { redirect } from "react-router";
import { createSupabaseServerClient } from "../../lib/supabase.server";
import { getCartCount } from "../shop/cart.server";
import { countUnreadNotifications } from "../notifications/notifications.server";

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

export type HeaderUser = {
  displayName: string;
  cartCount: number;
  unreadMessages: number;
  unreadNotifications: number;
  suspended: boolean;
  avatarUrl: string | null;
  /** Which dashboards this person has (for the profile menu). */
  areas?: { seller: boolean; courier: boolean; staff: string[]; affiliate?: boolean };
};

/** Session + what the header shows: "Hi, …", cart count, unread messages and notifications. */
export async function getHeaderUser(request: Request) {
  const session = await getSessionUser(request);
  let headerUser: HeaderUser | null = null;
  if (session.user) {
    const [{ data: profile }, cartCount, { data: unread }, unreadNotifications, { data: pub }, { data: store }, { data: courier }, { data: roleRows }, { data: affiliate }] = await Promise.all([
      session.supabase.from("profiles").select("display_name, suspended_at").eq("id", session.user.id).maybeSingle(),
      getCartCount(session.supabase, session.user.id),
      session.supabase.rpc("unread_conversation_count"),
      countUnreadNotifications(session.supabase),
      session.supabase.from("public_profiles").select("avatar_path").eq("user_id", session.user.id).maybeSingle(),
      session.supabase.from("stores").select("id").eq("owner_id", session.user.id).maybeSingle(),
      session.supabase.from("couriers").select("status").eq("user_id", session.user.id).maybeSingle(),
      session.supabase.from("user_roles").select("role").eq("user_id", session.user.id),
      // before migration 0045 this returns an error (no data): fine
      session.supabase.from("affiliates").select("status").eq("user_id", session.user.id).maybeSingle(),
    ]);
    headerUser = {
      displayName: profile?.display_name ?? session.user.email ?? "Account",
      cartCount,
      unreadMessages: typeof unread === "number" ? unread : 0,
      unreadNotifications,
      suspended: Boolean(profile?.suspended_at),
      avatarUrl: profileImageUrl((pub?.avatar_path as string | null | undefined) ?? null),
      areas: {
        seller: !!store,
        courier: (courier as { status?: string } | null)?.status === "approved",
        staff: ((roleRows as { role: string }[] | null) ?? []).map((r) => r.role),
        affiliate: !!(affiliate as { status?: string } | null)?.status,
      },
    };
  }
  return { ...session, headerUser };
}
