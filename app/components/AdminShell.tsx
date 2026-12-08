import type { ReactNode } from "react";
import { Form } from "react-router";

// Layout for every staff page: tabs on top, depending on the person's roles.
const TABS = [
  { href: "/admin", label: "📊 Dashboard", roles: ["admin", "moderator"] },
  { href: "/admin/analytics", label: "📈 Analytics", roles: ["admin", "moderator"] },
  { href: "/admin/users", label: "👥 Users", roles: ["admin"] },
  { href: "/admin/staff", label: "🪪 Staff roles", roles: ["admin"] },
  { href: "/admin/design", label: "🎨 Site design", roles: ["admin", "designer"] },
  { href: "/admin/banners", label: "📣 Banner ads", roles: ["admin", "moderator", "designer"] },
  { href: "/admin/videos", label: "🎬 Reported videos", roles: ["admin", "moderator"] },
  { href: "/admin/stores", label: "🏪 Stores", roles: ["admin", "moderator"] },
  { href: "/admin/listings", label: "📦 Listings", roles: ["admin", "moderator"] },
  { href: "/admin/digital", label: "💾 Digital review", roles: ["admin", "moderator"] },
  { href: "/admin/verifications", label: "✓ Verification", roles: ["admin", "moderator"] },
  { href: "/admin/disputes", label: "⚖️ Disputes", roles: ["admin", "support", "moderator"] },
  { href: "/admin/reports", label: "🚩 Reports", roles: ["admin", "moderator"] },
  { href: "/admin/reviews", label: "⭐ Reviews", roles: ["admin", "moderator"] },
  { href: "/admin/photos", label: "🖼️ Photos", roles: ["admin", "moderator"] },
  { href: "/admin/seo", label: "🔎 SEO", roles: ["admin", "moderator"] },
  { href: "/admin/assistant", label: "✨ AI assistant", roles: ["admin"] },
  { href: "/admin/referrals", label: "🎁 Referrals", roles: ["admin"] },
  { href: "/admin/payments", label: "💳 Payments & fees", roles: ["admin"] },
  { href: "/admin/gateways", label: "🔌 Payment gateways", roles: ["admin"] },
  { href: "/admin/promotions", label: "📣 Promotion payments", roles: ["admin"] },
  { href: "/admin/couriers", label: "🛵 Couriers", roles: ["admin", "moderator"] },
  { href: "/admin/deliveries", label: "🗺️ Deliveries", roles: ["admin", "moderator"] },
  { href: "/admin/support", label: "🛟 Support", roles: ["admin", "support"] },
  { href: "/admin/audit", label: "📜 Audit log", roles: ["admin"] },
];

export function AdminShell({ roles, active, title, children }: { roles: string[]; active: string; title: string; children: ReactNode }) {
  const tabs = TABS.filter((t) => t.roles.some((r) => roles.includes(r)));
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
      <p className="text-xs font-semibold uppercase tracking-wider text-gold-700">Marzeneb staff · {roles.join(", ")}</p>
      <nav aria-label="Staff sections" className="mt-3 flex flex-wrap gap-2 border-b border-brand-100 pb-3 print:hidden">
        {tabs.map((t) => (
          <a
            key={t.href}
            href={t.href}
            aria-current={active === t.href ? "page" : undefined}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${active === t.href ? "bg-brand-700 text-white" : "bg-white text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50"}`}
          >
            {t.label}
          </a>
        ))}
      </nav>
      <h1 className="mt-6 text-3xl font-bold text-ink">{title}</h1>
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
