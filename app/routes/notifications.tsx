import { data, Form, redirect } from "react-router";
import type { Route } from "./+types/notifications";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { listNotifications, markNotificationsRead, safeLink } from "../modules/notifications/notifications.server";
import { useLocale, useT, useTx } from "../i18n/useT";
import { NOTIFICATION_ICONS, notificationTitle } from "../i18n/notification-title";
import { formatDate } from "../lib/format";
import { PushToggle } from "../components/PushToggle";
import { getVapidPublicKey } from "../modules/push/push.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Notifications — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/notifications", { headers });
  const notifications = await listNotifications(supabase);
  return data(
    { headerUser, notifications, vapidPublicKey: getVapidPublicKey() },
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
    return data({ message: "notif.all_read" }, { headers });
  }
  return data({ message: "" }, { status: 400, headers });
}

// Titles start with an emoji; the big icon on the left already shows it
function plainTitle(title: string) {
  return title.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, "");
}



export default function Notifications({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, notifications, vapidPublicKey } = loaderData;
  const unread = notifications.filter((n) => !n.read).length;
  const t = useT();
  const tx = useTx();
  const locale = useLocale();

  function when(iso: string) {
    const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (minutes < 1) return t("time.just_now");
    if (minutes < 60) return t("time.min_ago", { n: minutes });
    if (minutes < 60 * 24) return t("time.h_ago", { n: Math.round(minutes / 60) });
    return formatDate(iso, locale, { day: "numeric", month: "short" });
  }

  function title(kind: string, saved: string) {
    const tr = notificationTitle(kind, saved);
    return tr ? t(tr.key, tr.vars) : plainTitle(saved);
  }

  return (
    <div className="flex flex-col">
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-bold text-ink">{t("notif.title")}</h1>
          {unread > 0 && (
            <Form method="post">
              <button name="intent" value="read-all" className="rounded-full border border-brand-200 bg-white px-4 py-2 text-sm font-semibold text-brand-800 hover:bg-brand-50">
                {t("notif.mark_all")}
              </button>
            </Form>
          )}
        </div>

        <PushToggle vapidPublicKey={vapidPublicKey} />

        {actionData?.message && (
          <p role="status" className="mt-4 rounded-xl bg-brand-50 p-3 text-sm text-brand-800">{tx(actionData.message)}</p>
        )}

        {notifications.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
            <p className="text-4xl" aria-hidden="true">🔔</p>
            <p className="mt-3 font-semibold text-ink">{t("notif.empty")}</p>
            <p className="mt-1 text-sm text-slate-600">{t("notif.empty_hint")}</p>
          </div>
        ) : (
          <ul className="mt-6 divide-y divide-brand-50 overflow-hidden rounded-2xl border border-brand-100 bg-white">
            {notifications.map((n) => (
              <li key={n.id}>
                <Form method="post">
                  <input type="hidden" name="intent" value="open" />
                  <input type="hidden" name="id" value={n.id} />
                  <input type="hidden" name="link" value={n.link ?? ""} />
                  <button className={`flex w-full items-start gap-3 px-4 py-4 text-start hover:bg-cream ${n.read ? "" : "bg-brand-50/60"}`}>
                    <span className="mt-0.5 text-2xl" aria-hidden="true">{NOTIFICATION_ICONS[n.kind] ?? "🔔"}</span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm ${n.read ? "font-medium text-slate-700" : "font-bold text-ink"}`}>
                        {title(n.kind, n.title)}
                        {!n.read && <span className="sr-only">{t("notif.new_sr")}</span>}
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
        <p className="mt-4 text-xs text-slate-500">{t("notif.messages_hint")}</p>
      </main>
    </div>
  );
}
