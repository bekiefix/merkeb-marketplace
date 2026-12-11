// Chapa tells us a payment changed. We don't trust the message itself: we
// take the reference and ask Chapa (verify API) before settling.
import type { Route } from "./+types/webhooks.chapa";
import { getWebhookSecret, verifyAndSettle } from "../modules/payments/gateways.server";
import { verifyChapaSignature } from "../modules/payments/webhook-signature";

const REF = /^[0-9a-f-]{36}$/i;

async function handle(ref: string | null | undefined) {
  if (ref && REF.test(ref)) await verifyAndSettle(ref, "chapa", null);
  return new Response("ok", { status: 200, headers: { "Cache-Control": "no-store" } });
}

// callback_url: GET ?trx_ref=…&ref_id=…&status=…
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  return handle(url.searchParams.get("trx_ref") ?? url.searchParams.get("tx_ref"));
}

// Webhook: POST JSON with tx_ref. When CHAPA_WEBHOOK_SECRET is set, the signature must be valid.
export async function action({ request }: Route.ActionArgs) {
  const raw = await request.text();
  const secret = getWebhookSecret("chapa");
  if (secret && !(await verifyChapaSignature(raw, request.headers, secret))) {
    return new Response("invalid signature", { status: 401 });
  }
  let body: { tx_ref?: string; trx_ref?: string } = {};
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return new Response("bad request", { status: 400 });
  }
  return handle(body.tx_ref ?? body.trx_ref);
}
