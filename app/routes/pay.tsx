// Choose how to pay (Chapa, card, PayPal) for an order, a promotion or a delivery fee.
import { useEffect } from "react";
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/pay";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { GATEWAY_LABEL, type GatewayName } from "../modules/payments/gateways";
import { isPayKind, loadPayable, startOnlineCheckout } from "../modules/payments/online-checkout.server";
import { formatMoney } from "../lib/money";
import { useT } from "../i18n/useT";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Pay — Marzeneb" }, { name: "robots", content: "noindex" }];
}

async function load(request: Request, kind: string, id: string) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect(`/login?redirectTo=/pay/${kind}/${id}`, { headers });
  if (!isPayKind(kind)) throw new Response("Not found", { status: 404, headers });
  const payable = await loadPayable(supabase, user, kind, id);
  if (!payable.ok && payable.reason === "not_found") throw new Response("Not found", { status: 404, headers });
  if (!payable.ok) throw redirect(payable.back, { headers });
  return { headerUser, supabase, headers, user, kind, ...payable };
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { headerUser, headers, amountMinor, title, back, gateways } = await load(request, params.kind, params.id);
  return data(
    { headerUser, kind: params.kind, amountMinor, title, back, gateways },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  await requireUser(request);
  const { supabase, headers, user, kind } = await load(request, params.kind, params.id);
  const gateway = String((await request.formData()).get("gateway") ?? "") as GatewayName;
  const result = await startOnlineCheckout(supabase, user, kind, params.id, gateway, new URL(request.url).origin);
  // The browser goes to the gateway (done in the page, so the security policy for forms isn't involved)
  if (result.ok) return data({ error: null, redirectUrl: result.redirectUrl }, { headers });
  return data({ error: result.error, redirectUrl: null }, { status: result.status, headers });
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
