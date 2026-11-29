// The history of one seller order: who changed what, and when.
export type TimelineEvent = { status: string; actor: string; note: string | null; created_at: string };

const LABEL: Record<string, string> = {
  awaiting_payment: "Order placed",
  paid: "Payment received",
  processing: "Seller is preparing / working on it",
  shipped: "Shipped",
  delivered: "Delivered",
  completed: "Buyer confirmed receipt",
  cancelled: "Cancelled",
};

const WHO: Record<string, string> = { buyer: "Buyer", seller: "Seller", system: "Merkeb", admin: "Merkeb support" };

export function OrderTimeline({ events }: { events: TimelineEvent[] }) {
  if (events.length === 0) return null;
  return (
    <ol className="relative ml-2 space-y-4 border-l-2 border-brand-100 pl-5">
      {events.map((e, i) => (
        <li key={i} className="relative">
          <span
            className={`absolute -left-[27px] top-1 h-3 w-3 rounded-full ${i === events.length - 1 ? "bg-gold-400 ring-4 ring-gold-100" : "bg-brand-500"}`}
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-ink">{LABEL[e.status] ?? e.status}</p>
          <p className="text-xs text-slate-500">
            {new Date(e.created_at).toLocaleString("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} ·{" "}
            {WHO[e.actor] ?? e.actor}
          </p>
          {e.note && <p className="mt-1 rounded-lg bg-cream px-3 py-1.5 text-sm text-slate-700">“{e.note}”</p>}
        </li>
      ))}
    </ol>
  );
}
