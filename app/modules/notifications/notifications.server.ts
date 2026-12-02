// Notifications (server-only). The database creates them automatically
// (new order, shipped, delivered, reviews…). Users can only read their own.
import type { SupabaseClient } from "@supabase/supabase-js";

export type Notification = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  created_at: string;
};

export async function listNotifications(supabase: SupabaseClient, limit = 50): Promise<Notification[]> {
  const { data } = await supabase
    .from("notifications")
    .select("id, kind, title, body, link, read_at, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((n) => ({
    id: n.id as string,
    kind: n.kind as string,
    title: n.title as string,
    body: (n.body as string | null) ?? null,
    link: safeLink(n.link as string | null),
    read: n.read_at !== null,
    created_at: n.created_at as string,
  }));
}

export async function countUnreadNotifications(supabase: SupabaseClient): Promise<number> {
  const { count } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .is("read_at", null);
  return count ?? 0;
}

/** Mark one notification read (or all, when id is null). */
export async function markNotificationsRead(supabase: SupabaseClient, id: string | null) {
  return supabase.rpc("mark_notifications_read", { target_notification: id });
}

/** Only links inside Marzeneb ("/orders/…"), never "//evil.com". */
export function safeLink(link: string | null): string | null {
  if (!link || !link.startsWith("/") || link.startsWith("//") || /[\u0000-\u001f\u007f\\]/.test(link)) return null;
  return link;
}
