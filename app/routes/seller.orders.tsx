import { data, useSearchParams } from "react-router";
import type { Route } from "./+types/seller.orders";
import { SiteHeader } from "../components/SiteHeader";
import { requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { formatMoney } from "../lib/money";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Orders — Seller — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const TABS = {
  todo: { label: "To fulfil", statuses: ["paid", "processing"] },
  delivery: { label: "In delivery", statuses: ["shipped", "delivered"] },
  awaiting: { label: "Awaiting payment", statuses: ["awaiting_payment"] },
  all: { label: "All", statuses: [] as string[] },
} as const;
type Tab = keyof typeof TABS;

type Row = {
  id: string;
  order_number: string;
  status: string;
  subtotal_minor: number;
  discount_minor: number;
  currency: "ETB";
  contact_name: string;
  ship_city: string | null;
  created_at: string;
  direct_status: string | null;
  order_items: { count: number }[];
};

export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const tabParam = new URL(request.url).searchParams.get("tab");
  const tab: Tab = tabParam === "awaiting" || tabParam === "all" || tabParam === "delivery" ? tabParam : "todo";

  // Row-level security: only THIS store's part of each order
  let query = supabase
    .from("seller_orders")
    .select("id, order_number, status, subtotal_minor, discount_minor, currency, contact_name, ship_city, created_at, direct_status, order_items(count)")
    .eq("store_id", store.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (TABS[tab].statuses.length) query = query.in("status", TABS[tab].statuses);

  const [{ data: rows }, { data: profile }, { count: todoCount }] = await Promise.all([
    query,
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    supabase.from("seller_orders").select("id", { count: "exact", head: true }).eq("store_id", store.id).in("status", ["paid", "processing"]),
  ]);

  return data(
    {
      displayName: profile?.display_name ?? user.email ?? "Seller",
      storeName: store.name,
      tab,
      todoCount: todoCount ?? 0,
      // Privacy: hide buyer names/cities on orders that aren't paid
      orders: ((rows as unknown as Row[] | null) ?? []).map((o) =>
        ["awaiting_payment", "cancelled"].includes(o.status) ? { ...o, contact_name: "Buyer", ship_city: null } : o,
      ),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const SELLER_STATUS: Record<string, { label: string; style: string }> = {
  awaiting_payment: { label: "Awaiting payment", style: "bg-slate-100 text-slate-700" },
  paid: { label: "New · paid", style: "bg-gold-100 text-gold-900" },
  processing: { label: "Processing", style: "bg-brand-50 text-brand-800" },
  shipped: { label: "Shipped", style: "bg-brand-50 text-brand-800" },
  delivered: { label: "Delivered", style: "bg-brand-50 text-brand-800" },
  completed: { label: "Completed", style: "bg-brand-700 text-white" },
  cancelled: { label: "Cancelled", style: "bg-slate-100 text-slate-500" },
};

export default function SellerOrders({ loaderData }: Route.ComponentProps) {
  const { displayName, storeName, tab, todoCount, orders } = loaderData;
  const [params] = useSearchParams();

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10">
        <a href="/seller" className="text-sm font-semibold text-brand-700">← Seller dashboard</a>
        <h1 className="mt-3 text-3xl font-bold text-ink">Orders</h1>
        <p className="mt-1 text-slate-600">{storeName}</p>

        <nav className="mt-6 flex gap-2 overflow-x-auto" aria-label="Order filters">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <a
              key={t}
              href={t === "todo" ? "/seller/orders" : `/seller/orders?tab=${t}`}
              aria-current={tab === t ? "page" : undefined}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold ${
                tab === t ? "bg-brand-700 text-white" : "bg-white text-brand-800 hover:bg-brand-50"
              }`}
            >
              {TABS[t].label}
              {t === "todo" && todoCount > 0 ? ` (${todoCount})` : ""}
            </a>
          ))}
        </nav>

        {orders.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
            <p className="font-semibold text-ink">{params.get("tab") ? "No orders here." : "No orders to fulfil right now."}</p>
            <p className="mt-1 text-sm text-slate-600">New paid orders appear here.</p>
          </div>
        ) : (
          <ul className="mt-6 space-y-3">
            {orders.map((o) => {
              const s = SELLER_STATUS[o.status] ?? { label: o.status, style: "bg-slate-100" };
              const items = o.order_items[0]?.count ?? 0;
              return (
                <li key={o.id}>
                  <a href={`/seller/orders/${o.id}`} className="flex flex-wrap items-center gap-4 rounded-2xl border border-brand-100 bg-white p-4 hover:border-gold-300">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-ink">{o.order_number}</p>
                      <p className="truncate text-sm text-slate-600">
                        {new Date(o.created_at).toLocaleString("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                        {" · "}
                        {o.contact_name}
                        {o.ship_city ? ` · ${o.ship_city}` : ""}
                        {" · "}
                        {items} item{items === 1 ? "" : "s"}
                      </p>
                    </div>
                    {o.status === "awaiting_payment" && o.direct_status === "reported" && (
                      <span className="rounded-full bg-gold-400 px-3 py-1 text-xs font-bold text-ink">💰 Buyer says paid — check</span>
                    )}
                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${s.style}`}>{s.label}</span>
                    <span className="w-28 text-right font-bold text-brand-700">{formatMoney({ amountMinor: o.subtotal_minor - o.discount_minor, currency: o.currency })}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
