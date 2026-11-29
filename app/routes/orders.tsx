import { data, redirect } from "react-router";
import type { Route } from "./+types/orders";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { getHeaderUser } from "../modules/auth/session.server";
import { formatMoney } from "../lib/money";

export function meta({}: Route.MetaArgs) {
  return [{ title: "My orders — Merkeb" }, { name: "robots", content: "noindex" }];
}

type Row = {
  id: string;
  order_number: string;
  status: "pending_payment" | "paid" | "cancelled";
  total_minor: number;
  currency: "ETB";
  created_at: string;
  seller_orders: { id: string; status: string; stores: { name: string } | null }[];
};

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/orders", { headers });
  // Row-level security: only this buyer's orders
  const { data: rows } = await supabase
    .from("orders")
    .select("id, order_number, status, total_minor, currency, created_at, seller_orders(id, status, stores(name))")
    .order("created_at", { ascending: false })
    .limit(50);
  return data(
    { headerUser, orders: (rows as unknown as Row[] | null) ?? [] },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const STATUS = {
  pending_payment: { label: "Waiting for payment", style: "bg-gold-100 text-gold-900" },
  paid: { label: "Paid", style: "bg-brand-50 text-brand-800" },
  cancelled: { label: "Cancelled", style: "bg-slate-100 text-slate-600" },
} as const;

export default function MyOrders({ loaderData }: Route.ComponentProps) {
  const { headerUser, orders } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <h1 className="text-3xl font-bold text-ink">My orders</h1>
        {orders.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
            <p className="text-4xl" aria-hidden="true">📦</p>
            <p className="mt-3 font-semibold text-ink">No orders yet</p>
            <a href="/" className="mt-4 inline-block rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600">
              Start shopping
            </a>
          </div>
        ) : (
          <ul className="mt-8 space-y-3">
            {orders.map((o) => (
              <li key={o.id}>
                <a
                  href={`/orders/${o.id}`}
                  className="flex flex-wrap items-center gap-4 rounded-2xl border border-brand-100 bg-white p-4 hover:border-gold-300"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">{o.order_number}</p>
                    <p className="truncate text-sm text-slate-600">
                      {new Date(o.created_at).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })}
                      {" · "}
                      {o.seller_orders.map((so) => so.stores?.name ?? "Seller").join(", ")}
                    </p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${STATUS[o.status].style}`}>{STATUS[o.status].label}</span>
                  <span className="w-28 text-right font-bold text-brand-700">
                    {formatMoney({ amountMinor: o.total_minor, currency: o.currency })}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
