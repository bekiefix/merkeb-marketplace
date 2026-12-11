// Starting an online payment (Chapa, card, PayPal) for an order, a promotion or
// a courier fee. Used by the website's /pay page and by the phone app's
// /api/mobile/pay endpoint, so both follow exactly the same rules.
//
// The amount always comes from the database (start_gateway_checkout). The
// payment is only marked paid later, after the server asked the gateway
// (pay.return, webhooks): nothing the browser or the app says counts.
import type { SupabaseClient } from "@supabase/supabase-js";

/** Only what we need from the signed-in user (website session or app token). */
type PayUser = { id: string; email?: string | null };
import { createGatewayCheckout, GatewayError, type GatewayName } from "./gateways";
import { getGatewayKeys, getServerSecret } from "./gateways.server";

const UUID = /^[0-9a-f-]{36}$/i;
export const PAY_KINDS = ["order", "promotion", "delivery"] as const;
export type PayKind = (typeof PAY_KINDS)[number];
export type PayGateway = { name: GatewayName; mode: "test" | "live"; etb_per_usd: number | null };

export type Payable =
  | { ok: true; amountMinor: number; title: string; back: string; gateways: PayGateway[] }
  | { ok: false; reason: "not_found" | "closed"; back: string };

export function isPayKind(v: unknown): v is PayKind {
  return typeof v === "string" && (PAY_KINDS as readonly string[]).includes(v);
}

/** What is being paid, how much, and which gateways can take it right now. Row-level security limits it to the user's own things. */
export async function loadPayable(supabase: SupabaseClient, user: PayUser, kind: PayKind, id: string): Promise<Payable> {
  if (!UUID.test(id)) return { ok: false, reason: "not_found", back: "/" };
  let amountMinor = 0;
  let title = "";
  let back = "/";
  if (kind === "order") {
    const { data: o } = await supabase.from("orders").select("id, order_number, total_minor, status, payment_mode").eq("id", id).maybeSingle();
    if (!o) return { ok: false, reason: "not_found", back };
    back = `/orders/${id}`;
    if (o.status !== "pending_payment" || o.payment_mode !== "platform") return { ok: false, reason: "closed", back };
    amountMinor = Number(o.total_minor);
    title = o.order_number as string;
  } else if (kind === "delivery") {
    const { data: d } = await supabase.from("deliveries").select("id, order_id, status, fee_minor, tip_minor, fee_method, fee_received_at, buyer_id").eq("id", id).maybeSingle();
    if (!d || d.buyer_id !== user.id) return { ok: false, reason: "not_found", back };
    back = `/orders/${d.order_id}`;
    if (d.status !== "delivered" || d.fee_received_at || d.fee_method !== "online") return { ok: false, reason: "closed", back };
    amountMinor = Number(d.fee_minor) + Number(d.tip_minor);
    title = Number(d.tip_minor) > 0 ? "Delivery fee + tip for your courier" : "Delivery fee for your courier";
  } else {
    const { data: p } = await supabase.from("promotions").select("id, price_minor, status, days, listings(title)").eq("id", id).maybeSingle();
    if (!p) return { ok: false, reason: "not_found", back };
    back = `/seller/promotions/${id}/pay`;
    if (p.status !== "pending_payment") return { ok: false, reason: "closed", back: "/seller/promotions" };
    amountMinor = Number(p.price_minor);
    title = `${p.days}-day promotion: ${(p.listings as unknown as { title: string } | null)?.title ?? ""}`;
  }
  const { data: gws } = await supabase.from("payment_gateways").select("name, mode, etb_per_usd").eq("enabled", true).order("sort");
  const keys = getGatewayKeys();
  // Only gateways that are switched on AND have keys on this server
  const gateways = ((gws as PayGateway[] | null) ?? [])
    .filter((g) => keys[g.name] && getServerSecret())
    .map((g) => ({ ...g, etb_per_usd: g.etb_per_usd === null ? null : Number(g.etb_per_usd) }));
  return { ok: true, amountMinor, title, back, gateways };
}

export type StartResult = { ok: true; redirectUrl: string } | { ok: false; error: "pay.err_unavailable" | "pay.err_closed" | "pay.err_gateway"; status: number };

/** Opens a checkout in the database, then at the gateway. Returns the gateway page to send the buyer to. */
export async function startOnlineCheckout(
  supabase: SupabaseClient,
  user: PayUser,
  kind: PayKind,
  id: string,
  gateway: GatewayName,
  origin: string,
  appScheme: string | null = null,
): Promise<StartResult> {
  const payable = await loadPayable(supabase, user, kind, id);
  if (!payable.ok) return { ok: false, error: "pay.err_closed", status: 400 };
  if (!payable.gateways.some((g) => g.name === gateway)) return { ok: false, error: "pay.err_unavailable", status: 400 };

  const { data: rows, error } = await supabase.rpc("start_gateway_checkout", { checkout_kind: kind, target: id, gateway });
  type Row = { checkout_id: string; amount_minor: number; currency: string; mode: "test" | "live"; title: string; cancel_path: string };
  const row = (rows as Row[] | null)?.[0];
  if (error || !row) return { ok: false, error: "pay.err_closed", status: 400 };

  const { data: profile } = await supabase.from("profiles").select("display_name, phone").eq("id", user.id).maybeSingle();
  const [firstName, ...rest] = String(profile?.display_name ?? "").trim().split(/\s+/);
  try {
    const { redirectUrl } = await createGatewayCheckout(gateway, getGatewayKeys(), {
      checkoutId: row.checkout_id,
      amountMinor: Number(row.amount_minor),
      currency: row.currency,
      mode: row.mode,
      title: row.title,
      email: user.email ?? "",
      firstName: firstName ?? "",
      lastName: rest.join(" "),
      phone: profile?.phone ?? null,
      origin,
      cancelPath: row.cancel_path,
      appScheme,
    });
    return { ok: true, redirectUrl };
  } catch (err) {
    console.error("Gateway checkout failed", gateway, err instanceof GatewayError ? err.message : err);
    return { ok: false, error: "pay.err_gateway", status: 502 };
  }
}
