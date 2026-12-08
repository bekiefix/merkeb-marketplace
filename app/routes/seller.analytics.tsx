import { data } from "react-router";
import type { Route } from "./+types/seller.analytics";
import { SiteHeader } from "../components/SiteHeader";
import { AnalyticsDashboard } from "../components/AnalyticsDashboard";
import { requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { loadReport } from "../modules/analytics/analytics.server";
import { readRange } from "../modules/analytics/analytics";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Store analytics — Marzeneb" }, { name: "robots", content: "noindex" }];
}

// Read-only report about the seller's own store.
export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const range = readRange(new URL(request.url));
  const [report, { data: profile }] = await Promise.all([
    loadReport(supabase, "seller", range.from, range.to),
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
  ]);
  return data(
    { report, preset: range.preset, store: { name: store.name, slug: store.slug }, headerUser: { displayName: (profile?.display_name as string | undefined) ?? user.email ?? "Seller" } },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export default function SellerAnalytics({ loaderData }: Route.ComponentProps) {
  const { report, preset, store, headerUser } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <div className="print:hidden"><SiteHeader user={headerUser} /></div>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <a href="/seller" className="text-sm font-semibold text-brand-700 print:hidden">← Seller dashboard</a>
        <h1 className="mt-2 text-3xl font-bold text-ink">📈 {store.name} — analytics</h1>
        <div className="mt-4">
          {report ? <AnalyticsDashboard scope="seller" report={report} preset={preset} base="/seller/analytics" storeSlug={store.slug} />
            : <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">Analytics couldn't load right now. Please try again later.</p>}
        </div>
      </main>
    </div>
  );
}
