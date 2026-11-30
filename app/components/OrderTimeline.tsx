// The history of one seller order: who changed what, and when.
import { useLocale, useTx } from "../i18n/useT";
import { formatDateTime } from "../lib/format";

export type TimelineEvent = { status: string; actor: string; note: string | null; created_at: string };

export function OrderTimeline({ events }: { events: TimelineEvent[] }) {
  const tx = useTx();
  const locale = useLocale();
  if (events.length === 0) return null;
  return (
    <ol className="relative ms-2 space-y-4 border-s-2 border-brand-100 ps-5">
      {events.map((e, i) => (
        <li key={i} className="relative">
          <span
            className={`absolute -start-[27px] top-1 h-3 w-3 rounded-full ${i === events.length - 1 ? "bg-gold-400 ring-4 ring-gold-100" : "bg-brand-500"}`}
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-ink">{tx(`timeline.${e.status}`)}</p>
          <p className="text-xs text-slate-500">
            {formatDateTime(e.created_at, locale)} · {tx(`who.${e.actor}`)}
          </p>
          {e.note && <p className="mt-1 rounded-lg bg-cream px-3 py-1.5 text-sm text-slate-700">“{e.note}”</p>}
        </li>
      ))}
    </ol>
  );
}
