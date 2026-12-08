// Staff roles (admin, support, moderator, designer) — server-only checks.
import { requireUser } from "./session.server";

export type StaffRole = "admin" | "support" | "moderator" | "designer";

/** Reads the CURRENT user's staff roles. Row-level security only returns their own. */
export async function getStaffRoles(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string,
): Promise<StaffRole[]> {
  const { data, error } = await supabase.from("user_roles").select("role").eq("user_id", userId);
  if (error || !data) return [];
  return data.map((row) => row.role as StaffRole);
}

/** Use in admin pages: signed-in AND has the role, otherwise blocked. */
export async function requireRole(request: Request, role: StaffRole) {
  const session = await requireUser(request);
  const roles = await getStaffRoles(session.supabase, session.user.id);
  if (!roles.includes(role)) {
    // 404 instead of 403: don't reveal that an admin area exists.
    throw new Response("Not found", { status: 404, headers: session.headers });
  }
  return { ...session, roles };
}


/** Signed-in AND has at least one of these roles (e.g. support or admin). */
export async function requireAnyRole(request: Request, allowed: StaffRole[]) {
  const session = await requireUser(request);
  const roles = await getStaffRoles(session.supabase, session.user.id);
  if (!roles.some((r) => allowed.includes(r))) {
    throw new Response("Not found", { status: 404, headers: session.headers });
  }
  return { ...session, roles };
}
