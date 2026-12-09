import type { ReactNode } from "react";
import { Form } from "react-router";

// Body of every staff page. The menu (by role) is in the dashboard sidebar —
// see app/modules/dashboard/nav.ts.
export function AdminShell({ title, children }: { roles: string[]; active: string; title: string; children: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:py-8">
      <h1 className="text-2xl font-bold text-ink sm:text-3xl">{title}</h1>
      {children}
    </main>
  );
}

// "Do it" button that first asks for a reason (saved in the audit log).
export function ReasonAction({
  intent,
  id,
  label,
  danger = false,
  placeholder = "Reason (shown to the person and saved in the audit log)",
}: {
  intent: string;
  id: string;
  label: string;
  danger?: boolean;
  placeholder?: string;
}) {
  return (
    <details key={`${intent}-${id}`} className="group inline-block text-left">
      <summary
        className={`cursor-pointer list-none rounded-full px-3 py-1.5 text-xs font-semibold ${danger ? "border border-red-300 text-red-700 hover:bg-red-50" : "border border-brand-300 text-brand-800 hover:bg-brand-50"}`}
      >
        {label}
      </summary>
      <Form method="post" className="mt-2 w-64 rounded-2xl bg-cream p-3 ring-1 ring-brand-100">
        <input type="hidden" name="intent" value={intent} />
        <input type="hidden" name="id" value={id} />
        <label className="sr-only" htmlFor={`reason-${intent}-${id}`}>Reason</label>
        <textarea id={`reason-${intent}-${id}`} name="reason" required minLength={5} maxLength={1000} rows={3} placeholder={placeholder}
          className="w-full rounded-xl border border-brand-200 px-3 py-2 text-sm" />
        <button className={`mt-2 w-full rounded-full py-2 text-sm font-semibold text-white ${danger ? "bg-red-700 hover:bg-red-800" : "bg-brand-700 hover:bg-brand-600"}`}>
          Confirm: {label}
        </button>
      </Form>
    </details>
  );
}
