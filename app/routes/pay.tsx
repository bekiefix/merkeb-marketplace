// Choose how to pay (Chapa, card, PayPal) for an order, a promotion or a delivery fee.
import { useEffect } from "react";
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/pay";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { createGatewayCheckout, GATEWAY_LABEL, GatewayError, type GatewayName } from "../modules/payments/gateways";
import { getGatewayKeys, getServerSecret } from "../modules/payments/gateways.server";
import { formatMoney } from "../lib/money";
import { useT } from "../i18n/useT";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Pay — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;
type Gateway = { name: GatewayName; mode: "test" | "live"; etb_per_usd: number | null };

async function load(request: Request, kind: string, id: string) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect(`/login?redirectTo=/pay/${kind}/${id}`, { headers });
  if (!UUID.test(id) || !["order", "promotion", "delivery"].includes(kind)) throw new Response("Not found", { status: 404, headers });

  let amountMinor = 0;
  let title = "";
  let back = "/";
  if (kind === "order") {
    const { data: o } = await supabase.from("orders").select("id, order_number, total_minor, status, payment_mode").eq("id", id).maybeSingle();
    if (!o) throw new Response("Not found", { status: 404, headers });
    if (o.status !== "pending_payment" || o.payment_mode !== "platform") throw redirect(`/orders/${id}`, { headers });
    amountMinor = Number(o.total_minor);
    title = o.order_number as string;
    back = `/orders/${id}`;
  } else if (kind === "delivery") {
    const { data: d } = await supabase.from("deliveries").select("id, order_id, status, fee_minor, tip_minor, fee_method, fee_received_at, buyer_id").eq("id", id).maybeSingle();
    if (!d || d.buyer_id !== user.id) throw new Response("Not found", { status: 404, headers });
    if (d.status !== "delivered" || d.fee_received_at || d.fee_method !== "online") throw redirect(`/orders/${d.order_id}`, { headers });
    amountMinor = Number(d.fee_minor) + Number(d.tip_minor);
    title = Number(d.tip_minor) > 0 ? "Delivery fee + tip for your courier" : "Delivery fee for your courier";
    back = `/orders/${d.order_id}`;
  } else {
    const { data: p } = await supabase.from("promotions").select("id, price_minor, status, days, listings(title)").eq("id", id).maybeSingle();
    if (!p) throw new Response("Not found", { status: 404, headers });
    if (p.status !== "pending_payment") throw redirect("/seller/promotions", { headers });
    amountMinor = Number(p.price_minor);
    title = `${p.days}-day promotion: ${(p.listings as unknown as { title: string } | null)?.title ?? ""}`;
    back = `/seller/promotions/${id}/pay`;
  }
  const { data: gws } = await supabase.from("payment_gateways").select("name, mode, etb_per_usd").eq("enabled", true).order("sort");
  const keys = getGatewayKeys();
  // Only gateways that are switched on AND have keys on this server
  const gateways = ((gws as Gateway[] | null) ?? []).filter((g) => keys[g.name] && getServerSecret());
  return { headerUser, supabase, headers, user, amountMinor, title, back, gateways };
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { headerUser, headers, amountMinor, title, back, gateways } = await load(request, params.kind, params.id);
  return data(
    { headerUser, kind: params.kind, amountMinor, title, back, gateways: gateways.map((g) => ({ ...g, etb_per_usd: g.etb_per_usd === null ? null : Number(g.etb_per_usd) })) },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  await requireUser(request);
  const { supabase, headers, user, gateways } = await load(request, params.kind, params.id);
  const gateway = String((await request.formData()).get("gateway") ?? "") as GatewayName;
  if (!gateways.some((g) => g.name === gateway)) return data({ error: "pay.err_unavailable" as const, redirectUrl: null }, { status: 400, headers });

  const { data: rows, error } = await supabase.rpc("start_gateway_checkout", { checkout_kind: params.kind, target: params.id, gateway });
  type Row = { checkout_id: string; amount_minor: number; currency: string; mode: "test" | "live"; title: string; cancel_path: string };
  const row = (rows as Row[] | null)?.[0];
  if (error || !row) return data({ error: "pay.err_closed" as const, redirectUrl: null }, { status: 400, headers });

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
      origin: new URL(request.url).origin,
      cancelPath: row.cancel_path,
    });
    // The browser goes to the gateway (done in the page, so the security policy for forms isn't involved)
    return data({ error: null, redirectUrl }, { headers });
  } catch (err) {
    console.error("Gateway checkout failed", gateway, err instanceof GatewayError ? err.message : err);
    return data({ error: "pay.err_gateway" as const, redirectUrl: null }, { status: 502, headers });
  }
}

export default function Pay({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, amountMinor, title, back, gateways } = loaderData;
  const t = useT();
  const busy = useNavigation().state !== "idle";
  const redirectUrl = actionData?.redirectUrl ?? null;

  useEffect(() => {
    if (redirectUrl) window.location.assign(redirectUrl);
  }, [redirectUrl]);

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-12">
        <div className="rounded-2xl border border-brand-100 bg-white p-6">
          <h1 className="text-2xl font-bold text-ink">{t("pay.choose")}</h1>
          <p className="mt-1 text-sm text-slate-600">{title}</p>
          <p className="mt-4 text-3xl font-bold text-brand-700">{formatMoney({ amountMinor, currency: "ETB" })}</p>

          {actionData?.error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{t(actionData.error)}</p>}
          {redirectUrl ? (
            <p className="mt-6 text-sm text-slate-600">
              {t("pay.redirecting")} <a href={redirectUrl} className="font-semibold text-brand-700 underline">{t("pay.continue")}</a>
            </p>
          ) : gateways.length === 0 ? (
            <p className="mt-6 rounded-xl bg-gold-50 p-3 text-sm text-gold-900">{t("pay.none")}</p>
          ) : (
            <Form method="post" className="mt-6 space-y-3">
              {gateways.map((g) => (
                <button key={g.name} name="gateway" value={g.name} disabled={busy}
                  className="flex w-full items-center justify-between rounded-2xl border border-brand-200 px-4 py-3 text-start font-semibold text-ink hover:border-brand-700 hover:bg-brand-50 disabled:opacity-60">
                  <span>
                    {GATEWAY_LABEL[g.name]}
                    {g.name === "paypal" && g.etb_per_usd && (
                      <span className="block text-xs font-normal text-slate-500">≈ ${(amountMinor / 100 / g.etb_per_usd).toFixed(2)} (1 USD = {g.etb_per_usd} birr)</span>
                    )}
                    {g.mode === "test" && <span className="block text-xs font-normal text-gold-800">{t("pay.test_mode")}</span>}
                  </span>
                  <span aria-hidden="true">→</span>
                </button>
              ))}
            </Form>
          )}
          <p className="mt-4 text-xs text-slate-500">🔒 {t("pay.secure")}</p>
          <a href={back} className="mt-6 inline-block text-sm font-semibold text-brand-700">← {t("pay.back")}</a>
        </div>
      </main>
    </div>
  );
}
