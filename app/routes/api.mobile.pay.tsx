// The phone app starts online payments here. The app sends the signed-in
// user's Supabase access token (Authorization: Bearer …), never a price or a
// "paid" flag: the amount comes from the database and the payment is only
// marked paid after the server asked the gateway (pay.return, webhooks).
//
// GET  /api/mobile/pay?kind=order&id=<uuid>      → what is due and which gateways can take it
// POST /api/mobile/pay {kind, id, gateway, app}  → the gateway page to open in the in-app browser
import type { Route } from "./+types/api.mobile.pay";
import { userFromBearer } from "../modules/auth/bearer.server";
import { GATEWAY_LABEL, isAppScheme, type GatewayName } from "../modules/payments/gateways";
import { isPayKind, loadPayable, startOnlineCheckout } from "../modules/payments/online-checkout.server";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" } });

export async function loader({ request }: Route.LoaderArgs) {
  const auth = await userFromBearer(request);
  if (!auth) return json({ error: "not_signed_in" }, 401);
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");
  const id = url.searchParams.get("id") ?? "";
  if (!isPayKind(kind)) return json({ error: "not_found" }, 404);
  const payable = await loadPayable(auth.supabase, auth.user, kind, id);
  if (!payable.ok) return json({ error: payable.reason }, payable.reason === "not_found" ? 404 : 409);
  return json({
    amountMinor: payable.amountMinor,
    title: payable.title,
    gateways: payable.gateways.map((g) => ({ ...g, label: GATEWAY_LABEL[g.name] })),
  });
}

export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const auth = await userFromBearer(request);
  if (!auth) return json({ error: "not_signed_in" }, 401);
  let body: { kind?: unknown; id?: unknown; gateway?: unknown; app?: unknown } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  if (!isPayKind(body.kind) || typeof body.id !== "string" || typeof body.gateway !== "string") return json({ error: "bad_request" }, 400);
  const result = await startOnlineCheckout(
    auth.supabase,
    auth.user,
    body.kind,
    body.id,
    body.gateway as GatewayName,
    new URL(request.url).origin,
    isAppScheme(body.app) ? body.app : null,
  );
  if (!result.ok) return json({ error: result.error }, result.status);
  return json({ redirectUrl: result.redirectUrl });
}
