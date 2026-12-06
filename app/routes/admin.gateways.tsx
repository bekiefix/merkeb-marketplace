import { data, Form } from "react-router";
import type { Route } from "./+types/admin.gateways";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { GATEWAY_LABEL, GATEWAYS, keyMode, type GatewayName } from "../modules/payments/gateways";
import { getGatewayKeys, getServerSecret, serverSecretWorks } from "../modules/payments/gateways.server";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Payment gateways — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Row = { name: GatewayName; enabled: boolean; mode: "test" | "live"; etb_per_usd: number | null };
type Late = { id: string; gateway: string; kind: string; amount_minor: number; currency: string; gateway_session: string | null; paid_at: string };

const SECRETS: Record<GatewayName, string[]> = {
  chapa: ["CHAPA_SECRET_KEY"],
  stripe: ["STRIPE_SECRET_KEY"],
  paypal: ["PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET"],
};

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const keys = getGatewayKeys();
  const [{ data: rows }, { data: late }, secretOk] = await Promise.all([
    supabase.from("payment_gateways").select("name, enabled, mode, etb_per_usd").order("sort"),
    supabase.from("gateway_checkouts").select("id, gateway, kind, amount_minor, currency, gateway_session, paid_at").eq("status", "paid_late").order("paid_at"),
    serverSecretWorks(),
  ]);
  const origin = new URL(request.url).origin;
  return data(
    {
      headerUser, roles, origin,
      serverSecretSet: getServerSecret() !== null,
      secretOk,
      gateways: ((rows as Row[] | null) ?? []).map((g) => ({
        ...g,
        etb_per_usd: g.etb_per_usd === null ? null : Number(g.etb_per_usd),
        hasKeys: !!keys[g.name],
        keyMode: keyMode(g.name, keys),
      })),
      late: ((late as Late[] | null) ?? []).map((l) => ({ ...l, amount_minor: Number(l.amount_minor) })),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin"]);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const reason = String(form.get("reason") ?? "").trim().slice(0, 1000);
  const fail = (message: string) => data({ ok: false, message }, { status: 400, headers });

  if (intent === "refunded") {
    const id = String(form.get("id") ?? "");
    const { error } = await supabase.rpc("admin_mark_checkout_refunded", { target_checkout: id, note: reason });
    return error ? fail(adminErrorText(error.message)) : data({ ok: true, message: "Marked as refunded." }, { headers });
  }

  const gateway = String(form.get("gateway") ?? "") as GatewayName;
  if (intent !== "save" || !GATEWAYS.includes(gateway)) return fail("Unknown action.");
  const enabled = form.get("enabled") === "on";
  const mode = form.get("mode") === "live" ? "live" : "test";
  const rateText = String(form.get("rate") ?? "").trim().replace(",", ".");
  const rate = gateway === "paypal" ? Number(rateText) : null;
  if (gateway === "paypal" && (!Number.isFinite(rate) || (rate ?? 0) <= 0 || (rate ?? 0) > 100000)) return fail("Enter how many birr one US dollar is (e.g. 160).");

  if (enabled) {
    // Never switch on a gateway that can't work
    if (!getGatewayKeys()[gateway]) return fail(`Add the ${SECRETS[gateway].join(" and ")} secret(s) in Cloudflare first.`);
    if (!(await serverSecretWorks())) return fail("The payment server secret isn't set up yet (see the steps on this page).");
    const km = keyMode(gateway, getGatewayKeys());
    if (km && km !== mode) return fail(`The ${gateway} key in Cloudflare is a ${km.toUpperCase()} key, but you chose ${mode.toUpperCase()} mode.`);
  }
  const { error } = await supabase.rpc("admin_update_gateway", { gateway, is_enabled: enabled, new_mode: mode, new_etb_per_usd: rate, reason });
  if (error) return fail(error.message.includes("INVALID_SETTING") ? "Check the values." : adminErrorText(error.message));
  return data({ ok: true, message: enabled ? `${gateway} is on (${mode} mode). Buyers will see it at checkout.` : `${gateway} is off.` }, { headers });
}

export default function AdminGateways({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, origin, serverSecretSet, secretOk, gateways, late } = loaderData;
  const anyOn = gateways.some((g) => g.enabled);
  const input = "mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm";
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/gateways" title="Payment gateways">
        <p className="mt-2 max-w-3xl text-sm text-slate-600">
          Switch online payment providers on or off. Their <strong>secret keys are kept in Cloudflare</strong> (never here, never in chat).
          When at least one gateway is on you can choose “Pay through Marzeneb” in <a href="/admin/payments" className="font-semibold text-brand-700 underline">Payments & fees</a>;
          sellers can then also pay promotions online. Always test in TEST mode before switching to LIVE.
        </p>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}

        <section className={`mt-4 max-w-3xl rounded-2xl p-4 text-sm ${secretOk ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>
          {secretOk ? "✅ Payment server secret is set up (Cloudflare and database match)." : (
            <>
              <p className="font-semibold">⚠️ Payment server secret {serverSecretSet ? "doesn't match the database" : "is missing"}.</p>
              <p className="mt-1">It lets only this server confirm payments. Follow “Payment gateways” in the owner's guide (docs/RUNNING-MARZENEB.md).</p>
            </>
          )}
        </section>

        <div className="mt-4 max-w-3xl space-y-4">
          {gateways.map((g) => (
            <Form key={g.name} method="post" className="rounded-2xl border border-brand-100 bg-white p-5 text-sm">
              <input type="hidden" name="gateway" value={g.name} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-lg font-bold capitalize text-ink">{g.name}</p>
                <span className={`rounded-full px-3 py-1 text-xs font-bold ${g.enabled ? "bg-brand-100 text-brand-800" : "bg-slate-100 text-slate-600"}`}>
                  {g.enabled ? `ON · ${g.mode.toUpperCase()}` : "OFF"}
                </span>
              </div>
              <p className="text-slate-600">{GATEWAY_LABEL[g.name]}</p>
              <p className={`mt-2 ${g.hasKeys ? "text-brand-800" : "text-red-700"}`}>
                {g.hasKeys ? `✓ Keys found in Cloudflare${g.keyMode ? ` (${g.keyMode.toUpperCase()} key)` : ""}` : `✗ Keys missing: ${SECRETS[g.name].join(", ")}`}
              </p>
              {g.name === "chapa" && <p className="mt-1 text-xs text-slate-500">Chapa dashboard → Webhooks: <span className="select-all font-mono">{origin}/webhooks/chapa</span></p>}
              {g.name === "stripe" && <p className="mt-1 text-xs text-slate-500">Stripe → Webhooks, event “checkout.session.completed”: <span className="select-all font-mono">{origin}/webhooks/stripe</span></p>}
              {g.name === "paypal" && <p className="mt-1 text-xs text-slate-500">PayPal is confirmed when the buyer comes back (no webhook needed). Buyers are charged in US dollars at your rate.</p>}
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <label className="flex items-center gap-2 font-semibold text-ink"><input type="checkbox" name="enabled" defaultChecked={g.enabled} className="h-5 w-5" /> On</label>
                <div>
                  <label className="block text-xs font-medium text-ink">Mode</label>
                  <select name="mode" defaultValue={g.mode} className={input}><option value="test">Test</option><option value="live">Live (real money)</option></select>
                </div>
                {g.name === "paypal" && (
                  <div><label className="block text-xs font-medium text-ink">Birr per 1 US dollar</label><input name="rate" defaultValue={g.etb_per_usd ?? 160} inputMode="decimal" className={input} /></div>
                )}
                <div className="sm:col-span-3"><label className="block text-xs font-medium text-ink">Reason for the change</label><input name="reason" required minLength={5} className={input} /></div>
              </div>
              <button name="intent" value="save" className="mt-3 rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600">Save {g.name}</button>
            </Form>
          ))}
        </div>
        {!anyOn && <p className="mt-4 max-w-3xl text-sm text-slate-600">No gateway is on: buyers pay sellers directly, and promotions are paid by transfer to Marzeneb's account.</p>}

        <section className="mt-8 max-w-3xl">
          <h2 className="text-lg font-bold text-ink">⚠️ Late payments to refund ({late.length})</h2>
          <p className="text-sm text-slate-600">Money that arrived after the order or promotion had closed. Refund it in the gateway's dashboard, then mark it here.</p>
          <ul className="mt-2 space-y-2">
            {late.length === 0 && <li className="rounded-2xl border border-dashed border-brand-200 bg-white p-4 text-center text-sm text-slate-500">None.</li>}
            {late.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-200 bg-white p-4 text-sm">
                <span className="flex-1">
                  <strong className="capitalize">{l.gateway}</strong> · {l.currency === "ETB" ? formatMoney({ amountMinor: l.amount_minor, currency: "ETB" }) : `$${(l.amount_minor / 100).toFixed(2)}`} · {l.kind}
                  <span className="block text-xs text-slate-500">ref. <span className="font-mono">{l.gateway_session ?? l.id}</span> · {formatDateTime(l.paid_at)}</span>
                </span>
                <ReasonAction intent="refunded" id={l.id} label="Mark refunded" placeholder="How it was refunded" />
              </li>
            ))}
          </ul>
        </section>
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
