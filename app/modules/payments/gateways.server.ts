// Gateway keys and the payment server secret come from Cloudflare secrets
// (.dev.vars locally). They are never stored in the database or sent to the browser.
import { env } from "cloudflare:workers";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "../../lib/supabase.server";
import { verifyGatewayCheckout, type GatewayKeys, type GatewayName } from "./gateways";

type PaymentEnv = {
  CHAPA_SECRET_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYMENT_SERVER_SECRET?: string;
  CHAPA_WEBHOOK_SECRET?: string;
  STRIPE_WEBHOOK_SECRET?: string;
};

const e = () => env as unknown as PaymentEnv;
const clean = (v?: string) => (v && v.trim().length > 0 ? v.trim() : undefined);

export function getGatewayKeys(): GatewayKeys {
  const v = e();
  const chapa = clean(v.CHAPA_SECRET_KEY);
  const stripe = clean(v.STRIPE_SECRET_KEY);
  const ppId = clean(v.PAYPAL_CLIENT_ID);
  const ppSecret = clean(v.PAYPAL_CLIENT_SECRET);
  return {
    ...(chapa ? { chapa: { secretKey: chapa } } : {}),
    ...(stripe ? { stripe: { secretKey: stripe } } : {}),
    ...(ppId && ppSecret ? { paypal: { clientId: ppId, clientSecret: ppSecret } } : {}),
  };
}

/** The secret a gateway signs its webhooks with, or undefined when not set (then only the verify call protects us). */
export function getWebhookSecret(gateway: "chapa" | "stripe") {
  return clean(gateway === "chapa" ? e().CHAPA_WEBHOOK_SECRET : e().STRIPE_WEBHOOK_SECRET);
}

export function getServerSecret() {
  const s = clean(e().PAYMENT_SERVER_SECRET);
  return s && s.length >= 32 ? s : null;
}

/** A client WITHOUT any user session (webhooks and returns use the server secret instead). */
export function serverClient(): SupabaseClient {
  const { url, publishableKey } = getSupabaseConfig();
  return createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export type ServerCheckout = { id: string; gateway: GatewayName; mode: "test" | "live"; amount_minor: number; currency: string; status: string; kind: string; done_path: string; cancel_path: string };

export async function getCheckoutForServer(checkoutId: string): Promise<ServerCheckout | null> {
  const secret = getServerSecret();
  if (!secret || !/^[0-9a-f-]{36}$/i.test(checkoutId)) return null;
  const { data } = await serverClient().rpc("server_get_checkout", { server_secret: secret, target_checkout: checkoutId });
  const row = (data as ServerCheckout[] | null)?.[0];
  return row ? { ...row, amount_minor: Number(row.amount_minor) } : null;
}

/** Is PAYMENT_SERVER_SECRET set here AND in the database (same value)? */
export async function serverSecretWorks() {
  const secret = getServerSecret();
  if (!secret) return false;
  const { error } = await serverClient().rpc("server_get_checkout", { server_secret: secret, target_checkout: "00000000-0000-0000-0000-000000000000" });
  return !error;
}

/**
 * Verify with the gateway, then settle in the database.
 * Returns "paid" | "paid_late" | "pending" | "failed".
 */
export async function verifyAndSettle(checkoutId: string, gateway: GatewayName, sessionRef: string | null) {
  const checkout = await getCheckoutForServer(checkoutId);
  if (!checkout || checkout.gateway !== gateway) return { result: "failed" as const, checkout: null };
  if (checkout.status !== "started") return { result: checkout.status === "paid" ? ("paid" as const) : ("paid_late" as const), checkout };
  let verified;
  try {
    verified = await verifyGatewayCheckout(gateway, getGatewayKeys(), checkout.mode, checkoutId, sessionRef);
  } catch (err) {
    console.error("Payment verification failed", gateway, err);
    return { result: "pending" as const, checkout };
  }
  if (!verified) return { result: "failed" as const, checkout };
  if (!verified.paid) return { result: "pending" as const, checkout };
  const { data, error } = await serverClient().rpc("settle_gateway_checkout", {
    server_secret: getServerSecret(),
    target_checkout: checkoutId,
    gateway,
    session_ref: verified.sessionRef,
    paid_amount_minor: verified.amountMinor,
    paid_currency: verified.currency,
  });
  if (error) {
    console.error("Payment settle failed", gateway, checkoutId, error.message);
    return { result: "failed" as const, checkout };
  }
  return { result: (data === "paid_late" ? "paid_late" : "paid") as "paid" | "paid_late", checkout };
}

/** Can people pay online right now? (a gateway is on, its keys are here, and the server secret is set) */
export async function onlinePaymentReady(supabase: SupabaseClient) {
  if (!getServerSecret()) return false;
  const { data } = await supabase.from("payment_gateways").select("name").eq("enabled", true);
  const keys = getGatewayKeys();
  return ((data as { name: GatewayName }[] | null) ?? []).some((g) => Boolean(keys[g.name]));
}
