import { data, redirect } from "react-router";
import type { Route } from "./+types/admin";
import { LineChart } from "../components/charts";
import { ActivityList, DashHeader, lastDays, MetricCards, Panel, TodoList, type Todo } from "../components/DashboardWidgets";
import { loadReport } from "../modules/analytics/analytics.server";
import { getHeaderUser } from "../modules/auth/session.server";
import { requireStaff } from "../modules/admin/admin.server";
import { formatMoney } from "../lib/money";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Admin dashboard — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type Stats = Record<string, number>;

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator", "support", "designer"]);
  if (!roles.includes("admin") && !roles.includes("moderator")) {
    throw redirect(roles.includes("support") ? "/admin/support" : "/admin/design", { headers });
  }
  const { headerUser, supabase } = await getHeaderUser(request);
  const range = lastDays(30);
  const [{ data: stats }, { data: promos }, { data: digital }, report, { data: audit }] = await Promise.all([
    supabase.rpc("admin_dashboard_stats"),
    roles.includes("admin") ? supabase.rpc("admin_promotion_payments", { max_rows: 500 }) : Promise.resolve({ data: [] }),
    supabase.rpc("staff_digital_review_queue"),
    loadReport(supabase, "admin", range.from, range.to),
    roles.includes("admin")
      ? supabase.from("admin_audit_log").select("actor_name, action, target_label, created_at").order("created_at", { ascending: false }).limit(8)
      : Promise.resolve({ data: [] }),
  ]);
  const money = !!report?.money;
  return data(
    {
      headerUser, roles, stats: (stats as Stats | null) ?? {},
      promotionsToCheck: ((promos as unknown[] | null) ?? []).length, digitalToReview: ((digital as unknown[] | null) ?? []).length,
      money,
      series: (report?.series ?? []).map((d) => ({ x: d.day.slice(5), y: Number(money ? d.gmv ?? 0 : d.orders) })),
      visitors30: Number(report?.kpis.visitors ?? 0),
      audit: (audit as { actor_name: string; action: string; target_label: string | null; created_at: string }[] | null) ?? [],
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export default function AdminDashboard({ loaderData }: Route.ComponentProps) {
  const { roles, stats, promotionsToCheck, digitalToReview, money, series, visitors30, audit } = loaderData;
  const n = (k: string) => Number(stats[k] ?? 0);
  const birr = (m: number) => formatMoney({ amountMinor: m, currency: "ETB" });
  const isAdmin = roles.includes("admin");
  const todos: Todo[] = [
    ...(n("disputes_escalated") > 0 ? [{ label: "Disputes for Marzeneb to decide", href: "/admin/disputes", icon: "⚖️", urgent: true, count: n("disputes_escalated") }] : []),
    ...(isAdmin && n("tickets_open") > 0 ? [{ label: "Support tickets waiting", href: "/admin/support", icon: "🛟", urgent: true, count: n("tickets_open") }] : []),
    ...(n("reports_open") > 0 ? [{ label: "Message reports to review", href: "/admin/reports", icon: "🚩", count: n("reports_open") }] : []),
    ...(n("verifications_pending") > 0 ? [{ label: "Verification requests", href: "/admin/verifications", icon: "✓", count: n("verifications_pending") }] : []),
    ...(digitalToReview > 0 ? [{ label: "Digital products to review", href: "/admin/digital", icon: "💾", count: digitalToReview }] : []),
    ...(isAdmin && promotionsToCheck > 0 ? [{ label: "Promotion payments to check", href: "/admin/promotions", icon: "📣", count: promotionsToCheck }] : []),
  ];

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      <DashHeader title="Marketplace overview" subtitle={`Signed in as ${roles.join(", ")} · last 30 days`}
        actions={<a href="/admin/analytics" className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-brand-800 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50">📈 Full analytics</a>} />

      <MetricCards items={[
        { label: "Sales · 30 days", value: birr(n("sales_30d_minor")), icon: "💰", tone: "green", hint: `${n("orders_paid_30d")} paid orders` },
        { label: "Users", value: n("users_total").toLocaleString("en"), icon: "👥", tone: "blue", hint: `${n("users_new_7d")} new this week`, href: isAdmin ? "/admin/users" : undefined },
        { label: "Stores", value: n("stores_total").toLocaleString("en"), icon: "🏪", tone: "gold", hint: `${n("stores_suspended")} suspended`, href: "/admin/stores" },
        { label: "Active listings", value: n("listings_active").toLocaleString("en"), icon: "📦", tone: "brand", hint: `${visitors30.toLocaleString("en")} visitors in 30 days`, href: "/admin/listings" },
      ]} />

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title={money ? "Sales per day" : "Orders per day"} action={{ href: "/admin/analytics", label: "Details" }} className="lg:col-span-2">
          {series.length > 0 ? <LineChart points={series} format={(v) => (money ? `ETB ${new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v / 100)}` : String(v))} label={money ? "Sales" : "Orders"} height={200} integer={!money} />
            : <p className="py-10 text-center text-sm text-slate-500">No data yet.</p>}
        </Panel>
        <Panel title="Needs attention"><TodoList items={todos} /></Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title="Money · 30 days" className={isAdmin ? "" : "lg:col-span-3"}>
          <dl className="space-y-3 text-sm">
            {([["Order value", birr(n("sales_30d_minor"))], ["Promotion income", birr(n("promotion_income_30d_minor"))], ["Refunds recorded", birr(n("refunds_30d_minor"))], ["Unpaid orders waiting", String(n("orders_pending"))], ["Open disputes (buyer & seller)", String(n("disputes_open"))]] as const).map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2 last:border-0"><dt className="text-slate-500">{k}</dt><dd className="font-semibold text-ink">{v}</dd></div>
            ))}
          </dl>
        </Panel>
        {isAdmin && (
          <Panel title="Recent staff actions" action={{ href: "/admin/audit", label: "Audit log" }} className="lg:col-span-2">
            <ActivityList empty="Nothing yet."
              items={audit.map((a) => ({ icon: "📜", title: `${a.actor_name} · ${a.action}`, sub: `${a.target_label ?? ""} · ${new Date(a.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}` }))} />
          </Panel>
        )}
      </div>
    </main>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Page not found</h1>
      <a href="/" className="mt-6 font-semibold text-brand-700">← Home</a>
    </div>
  );
}
