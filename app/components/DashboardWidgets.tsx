import type { ReactNode } from "react";
import { useT } from "../i18n/useT";

// Building blocks for the dashboard home pages: welcome header, number cards,
// a chart card, a to-do list and a recent-activity list.

export function DashHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold text-ink sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export type Metric = { label: string; value: string; icon: string; hint?: string; href?: string; tone?: "brand" | "gold" | "red" | "green" | "blue" };
const TONE = {
  brand: "bg-brand-50 text-brand-700", gold: "bg-gold-100 text-gold-800", red: "bg-red-50 text-red-700",
  green: "bg-green-50 text-green-700", blue: "bg-blue-50 text-blue-700",
} as const;

export function MetricCards({ items }: { items: Metric[] }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      {items.map((m) => {
        const body = (
          <>
            <span aria-hidden="true" className={`flex h-10 w-10 items-center justify-center rounded-xl text-lg ${TONE[m.tone ?? "brand"]}`}>{m.icon}</span>
            <p className="mt-3 text-xs font-medium text-slate-500">{m.label}</p>
            <p className="mt-0.5 break-words text-lg font-bold leading-tight text-ink sm:text-2xl">{m.value}</p>
            {m.hint && <p className="mt-0.5 truncate text-xs text-slate-500">{m.hint}</p>}
          </>
        );
        const cls = "block h-full rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 sm:p-5";
        return <li key={m.label}>{m.href ? <a href={m.href} className={`${cls} transition hover:-translate-y-0.5 hover:shadow-md`}>{body}</a> : <div className={cls}>{body}</div>}</li>;
      })}
    </ul>
  );
}

export function Panel({ title, action, children, className = "" }: { title: string; action?: { href: string; label: string }; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-bold text-ink">{title}</h2>
        {action && <a href={action.href} className="text-sm font-semibold text-brand-700 hover:underline">{action.label}</a>}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export type Todo = { label: string; href: string; icon: string; urgent?: boolean; count?: number };
export function TodoList({ items }: { items: Todo[] }) {
  const t = useT();
  if (items.length === 0) return <p className="rounded-xl bg-green-50 px-4 py-6 text-center text-sm font-medium text-green-800">{t("dash.all_done")}</p>;
  return (
    <ul className="space-y-2">
      {items.map((x) => (
        <li key={x.label}>
          <a href={x.href} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ring-1 transition hover:shadow-sm ${x.urgent ? "bg-red-50 text-red-800 ring-red-200" : "bg-slate-50 text-ink ring-slate-200"}`}>
            <span aria-hidden="true" className="text-base">{x.icon}</span>
            <span className="min-w-0 flex-1">{x.label}</span>
            {x.count ? <span className="rounded-full bg-red-600 px-2 text-xs font-bold leading-5 text-white">{x.count}</span> : null}
            <span aria-hidden="true" className="text-slate-400 rtl:rotate-180">›</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export type Activity = { title: string; sub: string; right?: string; href?: string; icon: string; status?: string };
const STATUS_TONE: Record<string, string> = {
  awaiting_payment: "bg-gold-100 text-gold-900", paid: "bg-blue-50 text-blue-700", processing: "bg-blue-50 text-blue-700",
  shipped: "bg-purple-50 text-purple-700", delivered: "bg-green-50 text-green-700", completed: "bg-green-50 text-green-700",
  cancelled: "bg-slate-100 text-slate-600", open: "bg-gold-100 text-gold-900", assigned: "bg-blue-50 text-blue-700",
  picked_up: "bg-purple-50 text-purple-700",
};
export function ActivityList({ items, empty }: { items: Activity[]; empty: string }) {
  if (items.length === 0) return <p className="py-6 text-center text-sm text-slate-500">{empty}</p>;
  return (
    <ul className="divide-y divide-slate-100">
      {items.map((a, i) => {
        const body = (
          <>
            <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100">{a.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-ink">{a.title}</span>
              <span className="block truncate text-xs text-slate-500">{a.sub}</span>
            </span>
            {a.status && <span className={`hidden rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize sm:inline ${STATUS_TONE[a.status] ?? "bg-slate-100 text-slate-600"}`}>{a.status.replace(/_/g, " ")}</span>}
            {a.right && <span className="shrink-0 text-sm font-semibold text-ink">{a.right}</span>}
          </>
        );
        return <li key={i}>{a.href ? <a href={a.href} className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-slate-50">{body}</a> : <div className="flex items-center gap-3 py-2.5">{body}</div>}</li>;
      })}
    </ul>
  );
}

/** Last N days as YYYY-MM-DD strings (for chart loaders). */
export function lastDays(n: number) {
  const to = new Date();
  const from = new Date(Date.now() - (n - 1) * 86400000);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}
