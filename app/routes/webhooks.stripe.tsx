// Stripe tells us a Checkout Session finished. We don't trust the message:
// we read the session back from Stripe (with our secret key) before settling.
import type { Route } from "./+types/webhooks.stripe";
import { verifyAndSettle } from "../modules/payments/gateways.server";

export async function action({ request }: Route.ActionArgs) {
  let event: { type?: string; data?: { object?: { id?: string; client_reference_id?: string } } } = {};
  try {
    event = (await request.json()) as typeof event;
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
