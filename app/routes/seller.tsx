import { data, useSearchParams } from "react-router";
import type { Route } from "./+types/seller";
import { VerifiedBadge } from "../components/VerifiedBadge";
import { requireUser } from "../modules/auth/session.server";
import { getMyStore } from "../modules/catalog/stores.server";
import { getPaymentSettings } from "../modules/payments/settings.server";
import { loadReport } from "../modules/analytics/analytics.server";
import { LineChart } from "../components/charts";
import { ActivityList, DashHeader, lastDays, MetricCards, Panel, TodoList, type Todo } from "../components/DashboardWidgets";
import { formatMoney } from "../lib/money";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Seller dashboard — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type OrderRow = { id: string; order_number: string; contact_name: string; status: string; subtotal_minor: number; created_at: string };
type ReviewRow = { reviewer_name: string; rating: number; comment: string | null; seller_reply: string | null; created_at: string };

export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const [{ data: profile }, store, settings] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    getMyStore(supabase, user.id),
    getPaymentSettings(supabase),
  ]);
  const base = { displayName: (profile?.display_name as string | undefined) ?? user.email ?? "Seller", store, mode: settings.mode };
  const noStore = { listingCounts: { active: 0, draft: 0, paused: 0 }, ordersToFulfil: 0, paymentsToCheck: 0, accountCount: 0, lowStock: 0, unanswered: 0, unread: 0, followers: 0, sales30: 0, orders30: 0, visitors30: 0, series: [] as { x: string; y: number }[], recentOrders: [] as OrderRow[], recentReviews: [] as ReviewRow[] };
  if (!store) return data({ ...base, ...noStore }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });

  const range = lastDays(30);
  const [{ data: rows }, { count: fulfil }, { count: reported }, { count: accounts }, { count: low }, { data: orders }, { data: reviews }, { count: noReply }, { data: unread }, followers, report] = await Promise.all([
    supabase.from("listings").select("status").eq("store_id", store.id),
    supabase.from("seller_orders").select("id", { count: "exact", head: true }).eq("store_id", store.id).in("status", ["paid", "processing"]),
    supabase.from("seller_orders").select("id", { count: "exact", head: true }).eq("store_id", store.id).eq("status", "awaiting_payment").eq("direct_status", "reported"),
    supabase.from("seller_payment_accounts").select("id", { count: "exact", head: true }).eq("store_id", store.id),
    supabase.from("listings").select("id", { count: "exact", head: true }).eq("store_id", store.id).eq("status", "active").eq("department", "physical").lte("stock_quantity", 2),
    supabase.from("seller_orders").select("id, order_number, contact_name, status, subtotal_minor, created_at").eq("store_id", store.id).order("created_at", { ascending: false }).limit(6),
    supabase.from("reviews").select("reviewer_name, rating, comment, seller_reply, created_at").eq("store_id", store.id).order("created_at", { ascending: false }).limit(4),
    supabase.from("reviews").select("id", { count: "exact", head: true }).eq("store_id", store.id).is("seller_reply", null).not("comment", "is", null),
    supabase.rpc("unread_conversation_count"),
    supabase.from("stores").select("followers").eq("id", store.id).maybeSingle().then((r) => Number((r.data as { followers?: number } | null)?.followers ?? 0), () => 0),
    loadReport(supabase, "seller", range.from, range.to),
  ]);
  const listingCounts = { active: 0, draft: 0, paused: 0 };
  for (const r of rows ?? []) if (r.status in listingCounts) listingCounts[r.status as keyof typeof listingCounts]++;

  return data(
    {
      ...base,
      listingCounts,
      ordersToFulfil: fulfil ?? 0,
      paymentsToCheck: reported ?? 0,
      accountCount: accounts ?? 0,
      lowStock: low ?? 0,
      unanswered: noReply ?? 0,
      unread: typeof unread === "number" ? unread : 0,
      followers,
      sales30: Number(report?.kpis.gmv ?? 0),
      orders30: Number(report?.kpis.orders ?? 0),
      visitors30: Number(report?.kpis.visitors ?? 0),
      series: (report?.series ?? []).map((d) => ({ x: d.day.slice(5), y: Number(d.gmv ?? 0) })),
      recentOrders: ((orders as OrderRow[] | null) ?? []).map((o) => ({ ...o, subtotal_minor: Number(o.subtotal_minor) })),
      recentReviews: (reviews as ReviewRow[] | null) ?? [],
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const VERIFICATION_LABEL = { unverified: "Not verified yet", pending: "Verification pending", verified: "Verified seller", rejected: "Verification not approved" } as const;
const birr = (minor: number) => formatMoney({ amountMinor: minor, currency: "ETB" });
const compactBirr = (minor: number) => `ETB ${new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(minor / 100)}`;

export default function SellerDashboard({ loaderData: d }: Route.ComponentProps) {
  const [params] = useSearchParams();
  const store = d.store;

  if (!store) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
        <section className="rounded-3xl bg-gradient-to-br from-brand-700 to-brand-900 p-8 text-center text-white shadow-lg sm:p-12">
          <p className="text-5xl" aria-hidden="true">🏪</p>
          <h1 className="mt-4 text-3xl font-bold">Open your free store</h1>
          <p className="mx-auto mt-2 max-w-md text-brand-100">Sell physical products, digital products or services to buyers across Ethiopia. Listing is free.</p>
          <a href="/seller/store" className="mt-6 inline-block rounded-full bg-gold-400 px-8 py-3 font-semibold text-ink hover:bg-gold-300">Open my store</a>
        </section>
      </main>
    );
  }

  const rating = store.review_count > 0 ? (Math.round((store.rating_sum * 10) / store.review_count) / 10).toFixed(1) : "—";
  const todos: Todo[] = [
    ...(d.mode === "direct" && d.accountCount === 0 ? [{ label: "Add your telebirr or bank account — buyers can't check out until you do", href: "/seller/payment-accounts", icon: "⚠️", urgent: true }] : []),
    ...(d.paymentsToCheck > 0 ? [{ label: "Check payments — buyers say they paid you", href: "/seller/orders?tab=awaiting", icon: "💰", urgent: true, count: d.paymentsToCheck }] : []),
    ...(d.ordersToFulfil > 0 ? [{ label: "Prepare and ship orders", href: "/seller/orders", icon: "📦", urgent: true, count: d.ordersToFulfil }] : []),
    ...(d.unread > 0 ? [{ label: "Answer buyer messages", href: "/messages", icon: "💬", count: d.unread }] : []),
    ...(d.lowStock > 0 ? [{ label: "Products almost sold out (2 or fewer left)", href: "/seller/listings", icon: "📉", count: d.lowStock }] : []),
    ...(d.unanswered > 0 ? [{ label: "Reply to reviews", href: "/seller/reviews", icon: "⭐", count: d.unanswered }] : []),
    ...(d.listingCounts.draft > 0 ? [{ label: "Finish your draft listings", href: "/seller/listings", icon: "📝", count: d.listingCounts.draft }] : []),
    ...(store.verification_status === "unverified" || store.verification_status === "rejected" ? [{ label: "Get the Verified badge — buyers trust verified stores more", href: "/seller/verification", icon: "✓" }] : []),
  ];

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      {params.get("created") === "1" && <p role="status" className="rounded-xl bg-brand-50 p-4 text-sm text-brand-800">🎉 Your store is open! Share your store link with customers.</p>}
      {store.status === "suspended" && <p className="rounded-xl bg-red-50 p-4 text-sm text-red-800">Your store is suspended and hidden from buyers. Contact support for help.</p>}

      <DashHeader
        title={`Hello, ${d.displayName.split(" ")[0]} 👋`}
        subtitle={`${store.name} · ${store.city ?? "—"} · ${VERIFICATION_LABEL[store.verification_status]}`}
        actions={
          <>
            <a href="/seller/listings/new" className="rounded-full bg-gold-400 px-5 py-2.5 text-sm font-semibold text-ink shadow-sm hover:bg-gold-300">+ New listing</a>
            <a href={`/store/${store.slug}`} className="inline-flex items-center gap-1 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-brand-800 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50">
              View store {store.verification_status === "verified" && <VerifiedBadge />}
            </a>
          </>
        }
      />

      <MetricCards items={[
        { label: "Sales · last 30 days", value: birr(d.sales30), icon: "💰", tone: "green", hint: `${d.orders30} orders`, href: "/seller/analytics" },
        { label: "Orders to ship", value: String(d.ordersToFulfil), icon: "📦", tone: d.ordersToFulfil > 0 ? "red" : "brand", href: "/seller/orders" },
        { label: "Rating", value: rating, icon: "⭐", tone: "gold", hint: `${store.review_count} reviews`, href: "/seller/reviews" },
        { label: "Followers", value: String(d.followers), icon: "👥", tone: "blue", hint: `${d.visitors30} visitors in 30 days` },
      ]} />

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title="Sales · last 30 days" action={{ href: "/seller/analytics", label: "Full analytics" }} className="lg:col-span-2">
          {d.series.length > 0 ? <LineChart points={d.series} format={compactBirr} label="Sales" height={200} /> : <p className="py-10 text-center text-sm text-slate-500">No sales yet in the last 30 days.</p>}
        </Panel>
        <Panel title="To do">
          <TodoList items={todos} />
        </Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title="Recent orders" action={{ href: "/seller/orders", label: "All orders" }} className="lg:col-span-2">
          <ActivityList empty="No orders yet. Share your store link to get your first one!"
            items={d.recentOrders.map((o) => ({
              icon: "📦", title: `${o.order_number} · ${o.contact_name}`, sub: new Date(o.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }),
              status: o.status, right: birr(o.subtotal_minor), href: `/seller/orders/${o.id}`,
            }))} />
        </Panel>
        <Panel title="Latest reviews" action={{ href: "/seller/reviews", label: "All reviews" }}>
          <ActivityList empty="No reviews yet."
            items={d.recentReviews.map((r) => ({
              icon: "⭐", title: `${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)} · ${r.reviewer_name}`, sub: r.comment ?? "(no comment)",
              status: r.comment && !r.seller_reply ? "open" : undefined, href: "/seller/reviews",
            }))} />
        </Panel>
      </div>

      <Panel title="Listings" action={{ href: "/seller/listings", label: "Manage" }}>
        <div className="grid grid-cols-3 gap-3 text-center">
          {([["Active", d.listingCounts.active, "text-green-700"], ["Drafts", d.listingCounts.draft, "text-gold-800"], ["Paused", d.listingCounts.paused, "text-slate-500"]] as const).map(([label, n, c]) => (
            <a key={label} href="/seller/listings" className="rounded-xl bg-slate-50 p-4 hover:bg-slate-100">
              <p className={`text-2xl font-bold ${c}`}>{n}</p>
              <p className="text-xs font-medium text-slate-500">{label}</p>
            </a>
          ))}
        </div>
      </Panel>
    </main>
  );
}
