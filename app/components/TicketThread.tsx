import { formatDateTime } from "../lib/format";
import { useLocale, useT } from "../i18n/useT";

// Messages in a support ticket. Customers see "Marzeneb Support";
// staff also see internal notes (yellow) that customers never get.
type Message = {
  id: string;
  author_id: string | null;
  author_role: "customer" | "staff";
  body: string;
  is_internal: boolean;
  created_at: string;
};


export function TicketThread({
  messages,
  viewer,
  myId,
  customerName,
}: {
  messages: Message[];
  viewer: "customer" | "staff";
  myId: string;
  customerName: string;
}) {
  const t = useT();
  const locale = useLocale();
  const time = (iso: string) => formatDateTime(iso, locale);
  return (
    <ol className="space-y-4" aria-label={t("help.thread_label")}>
      {messages.map((m) => {
        if (m.is_internal) {
          return (
            <li key={m.id} className="rounded-2xl border border-dashed border-gold-400 bg-gold-50 p-4 text-sm">
              <p className="text-xs font-bold uppercase tracking-wide text-gold-800">
                🔒 Internal note{m.author_id === myId ? " · you" : ""} · not visible to the customer
              </p>
              <p dir="auto" className="mt-1 whitespace-pre-line break-words text-ink">{m.body}</p>
              <p className="mt-1 text-[11px] text-slate-500">{time(m.created_at)}</p>
            </li>
          );
        }
        const mine = viewer === m.author_role;
        const name =
          m.author_role === "staff"
            ? viewer === "staff" && m.author_id === myId
              ? t("help.you_support")
              : t("help.support_name")
            : viewer === "customer"
              ? t("help.you")
              : customerName;
        return (
          <li key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${mine ? "rounded-ee-sm bg-brand-700 text-white" : "rounded-es-sm bg-white text-ink ring-1 ring-brand-200"}`}>
              <p className={`text-xs font-bold ${mine ? "text-gold-300" : "text-brand-700"}`}>
                {m.author_role === "staff" && "🛟 "}
                {name}
              </p>
              <p dir="auto" className="mt-1 whitespace-pre-line break-words">{m.body}</p>
              <p className={`mt-1 text-[11px] ${mine ? "text-brand-200" : "text-slate-500"}`}>{time(m.created_at)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function TicketStatusBadge({ status, label, className }: { status: string; label: string; className: string }) {
  return (
    <span data-status={status} className={`inline-block rounded-full px-3 py-1 text-xs font-semibold ${className}`}>
      {label}
    </span>
  );
}
