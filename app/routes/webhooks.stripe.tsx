// Stripe tells us a Checkout Session finished. We don't trust the message:
// we read the session back from Stripe (with our secret key) before settling.
import type { Route } from "./+types/webhooks.stripe";
import { getWebhookSecret, verifyAndSettle } from "../modules/payments/gateways.server";
import { verifyStripeSignature } from "../modules/payments/webhook-signature";

// When STRIPE_WEBHOOK_SECRET is set, the Stripe-Signature header must be valid and recent.
export async function action({ request }: Route.ActionArgs) {
  const raw = await request.text();
  const secret = getWebhookSecret("stripe");
  if (secret && !(await verifyStripeSignature(raw, request.headers.get("stripe-signature"), secret))) {
    return new Response("invalid signature", { status: 401 });
  }
  let event: { type?: string; data?: { object?: { id?: string; client_reference_id?: string } } } = {};
  try {
    event = JSON.parse(raw) as typeof event;
  } catch {
    return new Response("bad request", { status: 400 });
  }
  const obj = event.data?.object;
  if (event.type?.startsWith("checkout.session.") && obj?.id && obj.client_reference_id && /^[0-9a-f-]{36}$/i.test(obj.client_reference_id)) {
    await verifyAndSettle(obj.client_reference_id, "stripe", obj.id);
  }
  return new Response("ok", { status: 200, headers: { "Cache-Control": "no-store" } });
}

export function loader() {
  return new Response("Method not allowed", { status: 405 });
}
