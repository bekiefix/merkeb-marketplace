// Turning a saved notification into the short message a phone shows.
// Safe for the browser and the Worker (no Cloudflare imports).
import { isLocale } from "../../i18n/locales";
import { notificationTitle } from "../../i18n/notification-title";
import { translate } from "../../i18n/translate";

export type PushRow = {
  notification_id: string; kind: string; title: string; body: string | null; link: string | null; language: string;
  endpoint: string; p256dh: string; auth: string;
};

export type PushMessage = { title: string; body: string; url: string; tag: string };

/** Only links inside Marzeneb (same rule as the notifications page). */
export function pushLink(link: string | null): string {
  if (!link || !link.startsWith("/") || link.startsWith("//") || /[\u0000-\u001f\u007f\\]/.test(link)) return "/notifications";
  return link;
}

const strip = (s: string) => s.replace(/^\p{Extended_Pictographic}️?\s*/u, "").trim();

export function pushMessage(row: Pick<PushRow, "notification_id" | "kind" | "title" | "body" | "link" | "language">): PushMessage {
  const locale = isLocale(row.language) ? row.language : "en";
  let title: string;
  if (row.kind === "message_new") {
    title = translate(locale, "push.message_from", { name: row.title });
  } else {
    const t = notificationTitle(row.kind, row.title);
    title = t ? translate(locale, t.key, t.vars) : row.title;
  }
  return {
    title: strip(title).slice(0, 120) || "Marzeneb",
    body: (row.body ?? "").slice(0, 240),
    url: pushLink(row.link),
    tag: row.notification_id,
  };
}
