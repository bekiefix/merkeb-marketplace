import { data } from "react-router";
import type { Route } from "./+types/admin.analytics";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell } from "../components/AdminShell";
import { AnalyticsDashboard } from "../components/AnalyticsDashboard";
import { getHeaderUser } from "../modules/auth/session.server";
import { requireStaff } from "../modules/admin/admin.server";
import { loadReport } from "../modules/analytics/analytics.server";
import { readRange } from "../modules/analytics/analytics";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Analytics — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

// Read-only: nothing on this page changes data.
export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const range = readRange(new URL(request.url));
  const report = await loadReport(supabase, "admin", range.from, range.to);
  return data({ headerUser, roles, report, preset: range.preset }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

export default function AdminAnalytics({ loaderData }: Route.ComponentProps) {
  const { headerUser, roles, report, preset } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <div className="print:hidden"><SiteHeader user={headerUser} /></div>
      <AdminShell roles={roles} active="/admin/analytics" title="Analytics">
        <h1 className="mt-4 text-2xl font-bold text-ink">📈 Marketplace analytics</h1>
        <div className="mt-4">
          {report ? <AnalyticsDashboard scope="admin" report={report} preset={preset} base="/admin/analytics" />
            : <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">Analytics couldn't load. Check that migration 0032 has been run in Supabase.</p>}
        </div>
      </AdminShell>
    </div>
  );
}
