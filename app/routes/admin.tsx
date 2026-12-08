import { data, redirect } from "react-router";
import type { Route } from "./+types/admin";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell } from "../components/AdminShell";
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
  const [{ data: stats }, { data: promos }, { data: digital }] = await Promise.all([
    supabase.rpc("admin_dashboard_stats"),
    roles.includes("admin") ? supabase.rpc("admin_promotion_payments", { max_rows: 500 }) : Promise.resolve({ data: [] }),
    supabase.rpc("staff_digital_review_queue"),
  ]);
  return data(
    { headerUser, roles, stats: (stats as Stats | null) ?? {}, promotionsToCheck: ((promos as unknown[] | null) ?? []).length, digitalToReview: ((digital as unknown[] | null) ?? []).length },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

function Card({ label, value, href, alert = false }: { label: string; value: string | number; href?: string; alert?: boolean }) {
  const body = (
    <>
      <p className={`text-3xl font-bold ${alert ? "text-red-700" : "text-ink"}`}>{value}</p>
      <p className="mt-1 text-sm text-slate-600">{label}</p>
    </>
  );
  return href ? (
    <a href={href} className="rounded-2xl bg-white p-5 ring-1 ring-brand-100 hover:ring-gold-300">{body}</a>
  ) : (
    <div className="rounded-2xl bg-white p-5 ring-1 ring-brand-100">{body}</div>
  );
}

export default function AdminDashboard({ loaderData }: Route.ComponentProps) {
  const { headerUser, roles, stats, promotionsToCheck, digitalToReview } = loaderData;
  const n = (k: string) => Number(stats[k] ?? 0);
  const birr = (k: string) => formatMoney({ amountMinor: n(k), currency: "ETB" });
  const isAdmin = roles.includes("admin");

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin" title="Dashboard">
        <h2 className="mt-6 text-sm font-semibold uppercase tracking-wider text-slate-500">Needs attention</h2>
        <div className="mt-2 grid gap-4 sm:grid-cols-4">
          <Card label={`Disputes for Marzeneb to decide (${n("disputes_open")} between buyer & seller)`} value={n("disputes_escalated")} href="/admin/disputes" alert={n("disputes_escalated") > 0} />
          <Card label="Support tickets waiting" value={n("tickets_open")} href={isAdmin ? "/admin/support" : undefined} alert={n("tickets_open") > 0} />
          <Card label="Message reports (open)" value={n("reports_open")} href="/admin/reports" alert={n("reports_open") > 0} />
          <Card label="Verification requests" value={n("verifications_pending")} href="/admin/verifications" alert={n("verifications_pending") > 0} />
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-4">
          <Card label="Digital products to review" value={digitalToReview} href="/admin/digital" alert={digitalToReview > 0} />
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Also check <a href="/admin/reviews" className="font-semibold text-brand-700 hover:underline">reported reviews</a>
          {isAdmin && <>, <a href="/admin/promotions" className="font-semibold text-brand-700 hover:underline">promotion payments ({promotionsToCheck})</a></>}
          {" "}and <a href="/admin/couriers" className="font-semibold text-brand-700 hover:underline">courier applications</a>.
        </p>

        <h2 className="mt-8 text-sm font-semibold uppercase tracking-wider text-slate-500">Marketplace · last 30 days</h2>
        <div className="mt-2 grid gap-4 sm:grid-cols-4">
          <Card label="Paid orders" value={n("orders_paid_30d")} />
          <Card label="Sales (order value)" value={birr("sales_30d_minor")} />
          <Card label="Promotion income" value={birr("promotion_income_30d_minor")} />
          <Card label="Refunds recorded" value={birr("refunds_30d_minor")} />
        </div>

        <h2 className="mt-8 text-sm font-semibold uppercase tracking-wider text-slate-500">People and catalog</h2>
        <div className="mt-2 grid gap-4 sm:grid-cols-4">
          <Card label={`Users (${n("users_new_7d")} new this week)`} value={n("users_total")} href={isAdmin ? "/admin/users" : undefined} />
          <Card label="Suspended accounts" value={n("users_suspended")} href={isAdmin ? "/admin/users?q=" : undefined} />
          <Card label={`Stores (${n("stores_suspended")} suspended)`} value={n("stores_total")} href="/admin/stores" />
          <Card label={`Active listings (${n("listings_removed")} removed)`} value={n("listings_active")} href="/admin/listings" />
        </div>
        <p className="mt-6 text-xs text-slate-500">Unpaid orders waiting right now: {n("orders_pending")}.</p>
      </AdminShell>
    </div>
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
