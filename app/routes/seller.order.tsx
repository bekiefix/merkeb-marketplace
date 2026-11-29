import { data } from "react-router";
import type { Route } from "./+types/seller.order";
import { SiteHeader } from "../components/SiteHeader";
import { requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { formatMoney } from "../lib/money";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Order ${loaderData?.order.order_number ?? ""} — Seller — Merkeb` }, { name: "robots", content: "noindex" }];
}

type SellerOrderDetail = {
  id: string;
  order_number: string;
  status: string;
  subtotal_minor: number;
  currency: "ETB";
  contact_name: string;
  contact_phone: string;
  ship_city: string | null;
  ship_address: string | null;
  buyer_note: string | null;
  created_at: string;
  order_items: { id: string; title: string; department: string; quantity: number; unit_price_minor: number; line_total_minor: number }[];
};

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request, params }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  if (!UUID.test(params.id)) throw new Response("Not found", { status: 404, headers });

  // Row-level security: sellers only ever see their OWN part of an order
  const [{ data: row }, { data: profile }] = await Promise.all([
    supabase
      .from("seller_orders")
      .select(
        "id, order_number, status, subtotal_minor, currency, contact_name, contact_phone, ship_city, ship_address, buyer_note, created_at, order_items(id, title, department, quantity, unit_price_minor, line_total_minor)",
      )
      .eq("id", params.id)
      .eq("store_id", store.id)
      .maybeSingle(),
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
  ]);
  const found = row as unknown as SellerOrderDetail | null;
  if (!found) throw new Response("Not found", { status: 404, headers });

  // Privacy: buyer contact details are only sent once the order is paid.
  const paid = !["awaiting_payment", "cancelled"].includes(found.status);
  const order = paid
    ? found
    : { ...found, contact_name: "", contact_phone: "", ship_city: null, ship_address: null, buyer_note: null };

  return data(
    { displayName: profile?.display_name ?? user.email ?? "Seller", order },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const STATUS_LABEL: Record<string, string> = {
  awaiting_payment: "Awaiting payment — don't send anything yet",
  paid: "Paid — ready for you to prepare",
  processing: "Processing",
  shipped: "Shipped",
  delivered: "Delivered",
  completed: "Completed",
  cancelled: "Cancelled — don't send anything",
};

export default function SellerOrder({ loaderData }: Route.ComponentProps) {
  const { displayName, order } = loaderData;
  const money = (m: number) => formatMoney({ amountMinor: m, currency: order.currency });
  const paid = !["awaiting_payment", "cancelled"].includes(order.status);
  const telHref = `tel:${order.contact_phone}`;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/seller/orders" className="text-sm font-semibold text-brand-700">← Orders</a>
        <h1 className="mt-3 text-2xl font-bold text-ink">{order.order_number}</h1>
        <p className="mt-1 text-sm text-slate-600">Received {new Date(order.created_at).toLocaleString("en")}</p>

        <p className={`mt-6 rounded-xl p-4 text-sm font-semibold ${paid ? "bg-brand-50 text-brand-800" : "bg-slate-100 text-slate-700"}`}>
          {STATUS_LABEL[order.status] ?? order.status}
        </p>

        <section className="mt-6 overflow-hidden rounded-2xl border border-brand-100 bg-white">
          <h2 className="bg-cream px-5 py-3 font-semibold text-ink">Items to send</h2>
          <ul className="divide-y divide-brand-50 px-5">
            {order.order_items.map((it) => (
              <li key={it.id} className="flex justify-between gap-4 py-3 text-sm">
                <span>
                  <strong>{it.quantity} ×</strong> {it.title}
                  <span className="ml-2 text-xs text-slate-500">({it.department})</span>
                </span>
                <span className="shrink-0">{money(it.line_total_minor)}</span>
              </li>
            ))}
          </ul>
          <p className="border-t border-brand-50 px-5 py-3 text-right font-bold text-brand-700">Your total {money(order.subtotal_minor)}</p>
        </section>

        <section className="mt-6 rounded-2xl border border-brand-100 bg-white p-5 text-sm">
          <h2 className="font-semibold text-ink">Buyer and delivery</h2>
          {paid ? (
            <dl className="mt-3 grid gap-3 sm:grid-cols-2">
              <div><dt className="text-slate-500">Name</dt><dd className="font-medium">{order.contact_name}</dd></div>
              <div><dt className="text-slate-500">Phone</dt><dd><a href={telHref} className="font-medium text-brand-700 underline">{order.contact_phone}</a></dd></div>
              {order.ship_address && (
                <div className="sm:col-span-2"><dt className="text-slate-500">Deliver to</dt><dd className="font-medium">{order.ship_address}, {order.ship_city}</dd></div>
              )}
              {order.buyer_note && (
                <div className="sm:col-span-2"><dt className="text-slate-500">Buyer's note</dt><dd className="italic">“{order.buyer_note}”</dd></div>
              )}
            </dl>
          ) : (
            <p className="mt-2 text-slate-600">Buyer details appear once the order is paid.</p>
          )}
        </section>

        <p className="mt-6 rounded-xl bg-cream p-4 text-sm text-slate-600">
          📦 Updating delivery status (processing → shipped → delivered) arrives in the next phase.
        </p>
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Order not found</h1>
      <a href="/seller/orders" className="mt-6 font-semibold text-brand-700">← Orders</a>
    </div>
  );
}
