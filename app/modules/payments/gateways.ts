// Talking to the payment gateways (Chapa, Stripe, PayPal).
// Kept free of Cloudflare imports so it can be tested with a fake `fetch`.
//
// Rules:
//  • We never trust the browser's "I paid" redirect. After the buyer comes
//    back (or a webhook arrives) we ASK THE GATEWAY with our secret key.
//  • The checkout id (from our database) is the reference we send to the
//    gateway, and it must come back unchanged.
//  • Amounts are whole cents/santim; the database compares them exactly.

export type GatewayName = "chapa" | "stripe" | "paypal";
export const GATEWAYS: GatewayName[] = ["chapa", "stripe", "paypal"];
export const GATEWAY_LABEL: Record<GatewayName, string> = {
  chapa: "Chapa — telebirr, CBE Birr, M-PESA, bank cards",
  stripe: "Card (Visa / Mastercard) — Stripe",
  paypal: "PayPal (paid in US dollars)",
};

export type GatewayKeys = {
  chapa?: { secretKey: string };
  stripe?: { secretKey: string };
  paypal?: { clientId: string; clientSecret: string };
};

export type CheckoutRequest = {
  checkoutId: string;
  amountMinor: number;
  currency: string; // "ETB" or "USD"
  mode: "test" | "live";
  title: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string | null;
  origin: string; // https://your-domain
  cancelPath: string;
};

export type Verified = { paid: boolean; amountMinor: number; currency: string; sessionRef: string } | null;

type Fetch = typeof fetch;

export class GatewayError extends Error {}

const json = async (res: Response) => {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {} as Record<string, unknown>;
  }
};
const toMinor = (v: unknown) => Math.round(Number(String(v ?? "").replace(/,/g, "")) * 100);
const decimal = (minor: number) => (minor / 100).toFixed(2);

export function returnUrl(origin: string, gateway: GatewayName, checkoutId: string) {
  return `${origin}/pay/return/${gateway}?ref=${encodeURIComponent(checkoutId)}`;
}

/** Ethiopian phone in the 09…/07… form Chapa expects, or undefined. */
export function chapaPhone(phone?: string | null) {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (/^251[79]\d{8}$/.test(digits)) return `0${digits.slice(3)}`;
  if (/^0[79]\d{8}$/.test(digits)) return digits;
  return undefined;
}

// --- Chapa -------------------------------------------------------------------
// Docs: developer.chapa.co — POST /v1/transaction/initialize, GET /v1/transaction/verify/<tx_ref>
const CHAPA = "https://api.chapa.co/v1";

async function chapaCreate(key: string, r: CheckoutRequest, f: Fetch) {
  const res = await f(`${CHAPA}/transaction/initialize`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      amount: decimal(r.amountMinor),
      currency: "ETB",
      email: r.email,
      first_name: r.firstName || "Marzeneb",
      last_name: r.lastName || "Customer",
      ...(chapaPhone(r.phone) ? { phone_number: chapaPhone(r.phone) } : {}),
      tx_ref: r.checkoutId,
      callback_url: `${r.origin}/webhooks/chapa`,
      return_url: returnUrl(r.origin, "chapa", r.checkoutId),
      customization: { title: "Marzeneb", description: "Marzeneb payment" },
    }),
  });
  const body = await json(res);
  const url = (body.data as { checkout_url?: string } | undefined)?.checkout_url;
  if (!res.ok || body.status !== "success" || !url) throw new GatewayError(`Chapa: ${String(body.message ?? res.status)}`);
  return { redirectUrl: url };
}

async function chapaVerify(key: string, checkoutId: string, f: Fetch): Promise<Verified> {
  const res = await f(`${CHAPA}/transaction/verify/${encodeURIComponent(checkoutId)}`, { headers: { Authorization: `Bearer ${key}` } });
  const body = await json(res);
  const d = body.data as { status?: string; tx_ref?: string; amount?: unknown; currency?: string; reference?: string } | undefined;
  if (!res.ok || !d || d.tx_ref !== checkoutId) return null;
  return { paid: body.status === "success" && d.status === "success", amountMinor: toMinor(d.amount), currency: (d.currency ?? "ETB").toUpperCase(), sessionRef: d.reference ?? checkoutId };
}

// --- Stripe ------------------------------------------------------------------
// Docs: docs.stripe.com — Checkout Sessions; ETB is a two-decimal currency.
const STRIPE = "https://api.stripe.com/v1";

async function stripeCreate(key: string, r: CheckoutRequest, f: Fetch) {
  const form = new URLSearchParams({
    mode: "payment",
    client_reference_id: r.checkoutId,
    "metadata[checkout_id]": r.checkoutId,
    customer_email: r.email,
    success_url: `${returnUrl(r.origin, "stripe", r.checkoutId)}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${r.origin}${r.cancelPath}`,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": r.currency.toLowerCase(),
    "line_items[0][price_data][unit_amount]": String(r.amountMinor),
    "line_items[0][price_data][product_data][name]": r.title,
  });
  const res = await f(`${STRIPE}/checkout/sessions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const body = await json(res);
  if (!res.ok || typeof body.url !== "string") {
    throw new GatewayError(`Stripe: ${String((body.error as { message?: string } | undefined)?.message ?? res.status)}`);
  }
  return { redirectUrl: body.url };
}

async function stripeVerify(key: string, checkoutId: string, sessionId: string, f: Fetch): Promise<Verified> {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return null;
  const res = await f(`${STRIPE}/checkout/sessions/${sessionId}`, { headers: { Authorization: `Bearer ${key}` } });
  const s = await json(res);
  if (!res.ok || s.client_reference_id !== checkoutId) return null;
  return { paid: s.payment_status === "paid", amountMinor: Number(s.amount_total ?? 0), currency: String(s.currency ?? "").toUpperCase(), sessionRef: sessionId };
}

// --- PayPal ------------------------------------------------------------------
// Docs: developer.paypal.com — OAuth client credentials, Orders v2 (create → payer-action link → capture)
const paypalBase = (mode: "test" | "live") => (mode === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com");

async function paypalToken(k: { clientId: string; clientSecret: string }, mode: "test" | "live", f: Fetch) {
  const res = await f(`${paypalBase(mode)}/v1/oauth2/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${btoa(`${k.clientId}:${k.clientSecret}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  const body = await json(res);
  if (!res.ok || typeof body.access_token !== "string") throw new GatewayError("PayPal: sign-in failed");
  return body.access_token;
}

async function paypalCreate(k: { clientId: string; clientSecret: string }, r: CheckoutRequest, f: Fetch) {
  const token = await paypalToken(k, r.mode, f);
  const res = await f(`${paypalBase(r.mode)}/v2/checkout/orders`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "PayPal-Request-Id": r.checkoutId },
    body: JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [{ reference_id: r.checkoutId, custom_id: r.checkoutId, description: r.title.slice(0, 120), amount: { currency_code: "USD", value: decimal(r.amountMinor) } }],
      payment_source: {
        paypal: {
          experience_context: {
            brand_name: "Marzeneb",
            user_action: "PAY_NOW",
            shipping_preference: "NO_SHIPPING",
            return_url: returnUrl(r.origin, "paypal", r.checkoutId),
            cancel_url: `${r.origin}${r.cancelPath}`,
          },
        },
      },
    }),
  });
  const body = await json(res);
  const links = (body.links as { rel: string; href: string }[] | undefined) ?? [];
  const link = links.find((l) => l.rel === "payer-action") ?? links.find((l) => l.rel === "approve");
  if (!res.ok || !link) throw new GatewayError(`PayPal: ${String(body.message ?? res.status)}`);
  return { redirectUrl: link.href };
}

type PaypalOrder = { id?: string; status?: string; purchase_units?: { custom_id?: string; payments?: { captures?: { status?: string; custom_id?: string; amount?: { currency_code?: string; value?: string } }[] } }[] };

function readPaypal(o: PaypalOrder, checkoutId: string): Verified {
  const unit = o.purchase_units?.[0];
  const cap = unit?.payments?.captures?.[0];
  if ((unit?.custom_id ?? cap?.custom_id) !== checkoutId || !cap) return null;
  return { paid: o.status === "COMPLETED" && cap.status === "COMPLETED", amountMinor: toMinor(cap.amount?.value), currency: (cap.amount?.currency_code ?? "").toUpperCase(), sessionRef: o.id ?? "" };
}

async function paypalCapture(k: { clientId: string; clientSecret: string }, mode: "test" | "live", checkoutId: string, orderId: string, f: Fetch): Promise<Verified> {
  if (!/^[A-Z0-9]{5,40}$/.test(orderId)) return null;
  const token = await paypalToken(k, mode, f);
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" };
  const res = await f(`${paypalBase(mode)}/v2/checkout/orders/${orderId}/capture`, { method: "POST", headers, body: "{}" });
  if (res.ok) return readPaypal((await json(res)) as PaypalOrder, checkoutId);
  // Already captured (e.g. the buyer reloaded the page): read the order instead
  const again = await f(`${paypalBase(mode)}/v2/checkout/orders/${orderId}`, { headers });
  return again.ok ? readPaypal((await json(again)) as PaypalOrder, checkoutId) : null;
}

// --- Public API --------------------------------------------------------------

export async function createGatewayCheckout(gateway: GatewayName, keys: GatewayKeys, r: CheckoutRequest, f: Fetch = fetch) {
  if (gateway === "chapa" && keys.chapa) return chapaCreate(keys.chapa.secretKey, r, f);
  if (gateway === "stripe" && keys.stripe) return stripeCreate(keys.stripe.secretKey, r, f);
  if (gateway === "paypal" && keys.paypal) return paypalCreate(keys.paypal, r, f);
  throw new GatewayError(`${gateway} is not configured`);
}

/** Asks the gateway whether this checkout was really paid. `sessionRef`: Stripe session id / PayPal order id. */
export async function verifyGatewayCheckout(gateway: GatewayName, keys: GatewayKeys, mode: "test" | "live", checkoutId: string, sessionRef: string | null, f: Fetch = fetch): Promise<Verified> {
  if (gateway === "chapa" && keys.chapa) return chapaVerify(keys.chapa.secretKey, checkoutId, f);
  if (gateway === "stripe" && keys.stripe && sessionRef) return stripeVerify(keys.stripe.secretKey, checkoutId, sessionRef, f);
  if (gateway === "paypal" && keys.paypal && sessionRef) return paypalCapture(keys.paypal, mode, checkoutId, sessionRef, f);
  return null;
}

/** "test" / "live" read from the key itself, to warn about a mix-up. */
export function keyMode(gateway: GatewayName, keys: GatewayKeys): "test" | "live" | null {
  if (gateway === "chapa" && keys.chapa) return keys.chapa.secretKey.startsWith("CHASECK_TEST") ? "test" : "live";
  if (gateway === "stripe" && keys.stripe) return keys.stripe.secretKey.startsWith("sk_test_") || keys.stripe.secretKey.startsWith("rk_test_") ? "test" : "live";
  return null; // PayPal: chosen by the admin (sandbox or live)
}
