// The buyer comes back from the gateway. We never trust the URL: we ask the
// gateway, then settle in the database, then show the order (or promotion).
import { redirect } from "react-router";
import type { Route } from "./+types/pay.return";
import { verifyAndSettle } from "../modules/payments/gateways.server";
import { GATEWAYS, isAppScheme, type GatewayName } from "../modules/payments/gateways";

export async function loader({ request, params }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const gateway = params.gateway as GatewayName;
  const ref = url.searchParams.get("ref") ?? "";
  if (!GATEWAYS.includes(gateway) || !/^[0-9a-f-]{36}$/i.test(ref)) throw redirect("/");
  // Stripe: session_id · PayPal: token (= PayPal order id) · Chapa: our ref is enough
  const sessionRef = gateway === "stripe" ? url.searchParams.get("session_id") : gateway === "paypal" ? url.searchParams.get("token") : null;
  const { result, checkout } = await verifyAndSettle(ref, gateway, sessionRef);
  // Started in the phone app: send the buyer back into the app. The result is
  // only a hint for the screen; the app reads the real status from the database.
  const app = url.searchParams.get("app");
  if (isAppScheme(app)) {
    const appResult = !checkout ? "failed" : result;
    return new Response(null, { status: 302, headers: { Location: `${app}://pay-done?result=${appResult}`, "Cache-Control": "no-store" } });
  }
  if (!checkout) throw redirect("/");
  if (result === "paid") throw redirect(checkout.done_path);
  if (result === "paid_late") throw redirect(`${checkout.cancel_path}${checkout.cancel_path.includes("?") ? "&" : "?"}payment=late`);
  throw redirect(`${checkout.cancel_path}${checkout.cancel_path.includes("?") ? "&" : "?"}payment=${result}`);
}
