import { data } from "react-router";
import type { Route } from "./+types/api.dash-search";
import { getHeaderUser } from "../modules/auth/session.server";
import { getStaffRoles } from "../modules/auth/roles.server";

type Hit = { href: string; title: string; sub: string; icon: string };

// Quick search in the top bar of each dashboard. Row-level security keeps every
// result to what this person may see.
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const area = url.searchParams.get("area");
  const raw = (url.searchParams.get("q") ?? "").trim().slice(0, 60);
  const { supabase, headers, user } = await getHeaderUser(request);
  const done = (hits: Hit[]) => data({ hits: hits.slice(0, 10) }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
  if (!user || raw.length < 2) return done([]);
  const q = raw.replace(/[%_,()\\]/g, " ").trim();
  const like = `%${q}%`;
  const birr = (m: number) => `ETB ${(Number(m) / 100).toLocaleString("en", { maximumFractionDigits: 2 })}`;

  if (area === "seller") {
    const { data: store } = await supabase.from("stores").select("id, slug").eq("owner_id", user.id).maybeSingle();
    if (!store) return done([]);
    const [{ data: listings }, { data: orders }] = await Promise.all([
      supabase.from("listings").select("id, title, status, price_minor").eq("store_id", store.id).ilike("title", like).limit(5),
      supabase.from("seller_orders").select("id, order_number, contact_name, status, subtotal_minor").eq("store_id", store.id)
        .or(`order_number.ilike.${like},contact_name.ilike.${like}`).order("created_at", { ascending: false }).limit(5),
    ]);
    return done([
      ...((orders as { id: string; order_number: string; contact_name: string; status: string; subtotal_minor: number }[] | null) ?? [])
        .map((o) => ({ href: `/seller/orders/${o.id}`, title: `Order ${o.order_number}`, sub: `${o.contact_name} · ${o.status} · ${birr(o.subtotal_minor)}`, icon: "📦" })),
      ...((listings as { id: string; title: string; status: string; price_minor: number }[] | null) ?? [])
        .map((l) => ({ href: `/seller/listings/${l.id}`, title: l.title, sub: `${l.status} · ${birr(l.price_minor)}`, icon: "🏷️" })),
    ]);
  }
  if (area === "admin") {
    const roles = await getStaffRoles(supabase, user.id);
    const hits: Hit[] = [];
    if (roles.includes("admin")) {
      const { data: users } = await supabase.rpc("admin_search_users", { search: q, max_rows: 5 });
      for (const u of (users as { id: string; display_name: string; email: string | null }[] | null) ?? []) {
        hits.push({ href: `/admin/users?q=${encodeURIComponent(u.email ?? u.display_name)}`, title: u.display_name, sub: u.email ?? "User", icon: "👤" });
      }
    }
    if (roles.includes("admin") || roles.includes("moderator")) {
      const { data: stores } = await supabase.rpc("admin_search_stores", { search: q, only_status: null, max_rows: 5 });
      for (const s of (stores as { name: string; slug: string; city: string | null; status: string }[] | null) ?? []) {
        hits.push({ href: `/admin/stores?q=${encodeURIComponent(s.name)}`, title: s.name, sub: `Store · ${s.city ?? "—"} · ${s.status}`, icon: "🏪" });
      }
      const { data: listings } = await supabase.from("listings").select("id, title, status").ilike("title", like).limit(5);
      for (const l of (listings as { id: string; title: string; status: string }[] | null) ?? []) {
        hits.push({ href: `/admin/listings?q=${encodeURIComponent(l.title)}`, title: l.title, sub: `Listing · ${l.status}`, icon: "📦" });
      }
    }
    return done(hits);
  }
  if (area === "courier") {
    const { data: rows } = await supabase.from("deliveries").select("id, status, fee_minor, seller_orders(order_number, ship_city)")
      .eq("courier_id", user.id).order("created_at", { ascending: false }).limit(50);
    const list = ((rows as unknown as { id: string; status: string; fee_minor: number; seller_orders: { order_number: string; ship_city: string | null } | null }[] | null) ?? [])
      .filter((d) => `${d.seller_orders?.order_number ?? ""} ${d.seller_orders?.ship_city ?? ""}`.toLowerCase().includes(q.toLowerCase()));
    return done(list.map((d) => ({ href: `/courier/jobs/${d.id}`, title: `Delivery ${d.seller_orders?.order_number ?? ""}`, sub: `${d.status} · ${birr(d.fee_minor)}`, icon: "🛵" })));
  }
  // My account: my orders by number or by a store name
  const { data: orders } = await supabase.from("seller_orders").select("order_id, order_number, status, subtotal_minor, stores(name), orders!inner(buyer_id)")
    .eq("orders.buyer_id", user.id).order("created_at", { ascending: false }).limit(60);
  const mine = ((orders as unknown as { order_id: string; order_number: string; status: string; subtotal_minor: number; stores: { name: string } | null }[] | null) ?? [])
    .filter((o) => `${o.order_number} ${o.stores?.name ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return done(mine.map((o) => ({ href: `/orders/${o.order_id}`, title: `${o.order_number} · ${o.stores?.name ?? ""}`, sub: `${o.status} · ${birr(o.subtotal_minor)}`, icon: "📦" })));
}
