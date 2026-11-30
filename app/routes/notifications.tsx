import { data, Form, redirect } from "react-router";
import type { Route } from "./+types/notifications";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { listNotifications, markNotificationsRead, safeLink } from "../modules/notifications/notifications.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Notifications — Merkeb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/notifications", { headers });
  const notifications = await listNotifications(supabase);
  return data(
    { headerUser, notifications },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "open") {
    // Mark this one read, then go to the page it is about
    const id = String(form.get("id") ?? "");
    if (UUID.test(id)) await markNotificationsRead(supabase, id);
    const link = safeLink(String(form.get("link") ?? "")) ?? "/notifications";
    throw redirect(link, { headers });
  }
  if (intent === "read-all") {
    await markNotificationsRead(supabase, null);
    return data({ message: "All notifications marked as read." }, { headers });
  }
  return data({ message: "" }, { status: 400, headers });
}

const ICONS: Record<string, string> = {
  order_new: "🛍️",
  order_shipped: "🚚",
  order_delivered: "📦",
  order_download: "⬇️",
  order_completed: "✅",
  review_new: "⭐",
  review_reply: "💬",
};

// Titles start with an emoji; the big icon on the left already shows it
function plainTitle(title: string) {
  return title.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, "");
}

function when(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return new Date(iso).toLocaleDateString("en", { day: "numeric", month: "short" });
}

export default function Notifications({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, notifications } = loaderData;
  const unread = notifications.filter((n) => !n.read).length;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-bold text-ink">Notifications</h1>
          {unread > 0 && (
            <Form method="post">
              <button name="intent" value="read-all" className="rounded-full border border-brand-200 bg-white px-4 py-2 text-sm font-semibold text-brand-800 hover:bg-brand-50">
                ✓ Mark all as read
              </button>
            </Form>
          )}
        </div>

        {actionData?.message && (
          <p role="status" className="mt-4 rounded-xl bg-brand-50 p-3 text-sm text-brand-800">{actionData.message}</p>
        )}

        {notifications.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
            <p className="text-4xl" aria-hidden="true">🔔</p>
            <p className="mt-3 font-semibold text-ink">No notifications yet</p>
            <p className="mt-1 text-sm text-slate-600">We'll tell you here about your orders, deliveries and reviews.</p>
          </div>
        ) : (
          <ul className="mt-6 divide-y divide-brand-50 overflow-hidden rounded-2xl border border-brand-100 bg-white">
            {notifications.map((n) => (
              <li key={n.id}>
                <Form method="post">
                  <input type="hidden" name="intent" value="open" />
                  <input type="hidden" name="id" value={n.id} />
                  <input type="hidden" name="link" value={n.link ?? ""} />
                  <button className={`flex w-full items-start gap-3 px-4 py-4 text-left hover:bg-cream ${n.read ? "" : "bg-brand-50/60"}`}>
                    <span className="mt-0.5 text-2xl" aria-hidden="true">{ICONS[n.kind] ?? "🔔"}</span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm ${n.read ? "font-medium text-slate-700" : "font-bold text-ink"}`}>
                        {plainTitle(n.title)}
                        {!n.read && <span className="sr-only"> (new)</span>}
                      </span>
                      {n.body && <span className="mt-0.5 block break-words text-sm text-slate-600">{n.body}</span>}
                      <span className="mt-1 block text-xs text-slate-500">{when(n.created_at)}</span>
                    </span>
                    {!n.read && <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-red-600" aria-hidden="true" />}
                  </button>
                </Form>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-xs text-slate-500">New messages appear under 💬 Messages, not here.</p>
      </main>
    </div>
  );
}
