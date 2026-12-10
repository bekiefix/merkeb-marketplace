import { useState } from "react";
import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/admin.market";
import { AdminShell } from "../components/AdminShell";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { forgetMarketCache, getMarketInfo, readyGateways } from "../modules/market/market.server";
import { getGatewayKeys, getServerSecret } from "../modules/payments/gateways.server";
import { ALL_COUNTRIES, countryName, CURRENCY_BY_COUNTRY, flag } from "../modules/market/market";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Market & countries — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, supabase, headers } = await requireStaff(request, ["admin"]);
  forgetMarketCache();
  const [info, { data: gateways, error }] = await Promise.all([
    getMarketInfo(),
    supabase.from("payment_gateways").select("name, enabled, mode").order("sort"),
  ]);
  const { error: notReady } = await supabase.rpc("market_info");
  const keys = getGatewayKeys() as Record<string, unknown>;
  return data(
    {
      roles,
      ready: !notReady,
      info,
      ready_gateways: readyGateways(info),
      serverSecret: !!getServerSecret(),
      gateways: ((gateways as { name: string; enabled: boolean; mode: string }[] | null) ?? []).map((g) => ({ ...g, keys: !!keys[g.name] })),
      gatewaysError: !!error,
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

function marketError(m: string) {
  if (m.includes("ETHIOPIA_ALWAYS_ON")) return "Ethiopia is always on.";
  if (m.includes("INVALID_RATE")) return "Type how many birr 1 unit costs, e.g. 155.5.";
  if (m.includes("INVALID_COUNTRY") || m.includes("INVALID_CURRENCY") || m.includes("INVALID_MODE")) return "Unknown value. Reload the page.";
  if (m.includes("Could not find") || m.includes("does not exist")) return "Run migration 0046 first (Supabase → SQL Editor).";
  return adminErrorText(m);
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin"]);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const reason = String(form.get("reason") ?? "").slice(0, 500);
  const done = (error: { message: string } | null, ok: string) => {
    forgetMarketCache();
    return error ? data({ ok: false, message: marketError(error.message) }, { status: 400, headers }) : data({ ok: true, message: ok }, { headers });
  };
  if (intent === "mode") {
    const mode = String(form.get("mode"));
    const { error } = await supabase.rpc("admin_set_market_mode", { new_mode: mode, reason });
    return done(error, mode === "global" ? "Global mode is on. Switch on the countries you want." : "Local mode: Ethiopia only, everything in Birr.");
  }
  if (intent === "country") {
    const [code, state] = String(form.get("country") ?? "").split(":");
    if (!ALL_COUNTRIES.includes(code)) return data({ ok: false, message: "Unknown country." }, { status: 400, headers });
    const { error } = await supabase.rpc("admin_set_country", { country: code, turn_on: state === "on", reason });
    return done(error, `${countryName(code)} is ${state === "on" ? "on" : "off"}.`);
  }
  if (intent === "rate") {
    const cur = String(form.get("currency") ?? "").toUpperCase();
    const text = String(form.get("rate") ?? "").trim().replace(",", ".");
    const rate = text === "" ? null : Number(text);
    if (rate !== null && !(rate > 0)) return data({ ok: false, message: marketError("INVALID_RATE") }, { status: 400, headers });
    const { error } = await supabase.rpc("admin_set_rate", { cur, new_rate: rate, reason });
    return done(error, rate === null ? `${cur} rate removed.` : `Saved: 1 ${cur} = ${rate} ETB.`);
  }
  return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
}

const field = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const GATEWAY_NAME: Record<string, string> = { chapa: "Chapa", stripe: "Stripe", paypal: "PayPal" };

export default function AdminMarket({ loaderData, actionData }: Route.ComponentProps) {
  const { roles, ready, info, ready_gateways: live, serverSecret, gateways } = loaderData;
  const busy = useNavigation().state === "submitting";
  const [q, setQ] = useState("");
  const [onlyOn, setOnlyOn] = useState(false);
  const global = info.mode === "global";
  const prototype = global && live.length === 0;
  const countries = ALL_COUNTRIES.map((c) => ({ code: c, name: countryName(c), on: c === "ET" || info.openCountries.includes(c) }))
    .filter((c) => (!onlyOn || c.on) && (c.name.toLowerCase().includes(q.toLowerCase()) || c.code === q.toUpperCase()))
    .sort((a, b) => Number(b.on) - Number(a.on) || a.name.localeCompare(b.name));
  const currencies = [...new Set(["USD", ...info.openCountries.filter((c) => c !== "ET").map((c) => CURRENCY_BY_COUNTRY[c] ?? "USD"), ...Object.keys(info.rates)])];

  return (
    <AdminShell roles={roles} active="/admin/market" title="🌍 Market & countries">
      {!ready && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">Run migration 0046 first (Supabase → SQL Editor).</p>}
      {actionData?.message && (
        <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
      )}

      <section className="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-lg font-bold text-ink">Mode</h2>
        <p className="mt-1 text-sm text-slate-600">
          Now: <b>{global ? "🌍 Global" : "🇪🇹 Local (Ethiopia)"}</b>
          {prototype && <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">PROTOTYPE label is showing</span>}
        </p>
        <ul className="mt-3 grid gap-3 text-sm text-slate-600 sm:grid-cols-2">
          <li className="rounded-xl bg-slate-50 p-3"><b className="text-ink">Local</b> — Ethiopia only. All prices and payments in Birr. Visitors from other countries can browse but not buy.</li>
          <li className="rounded-xl bg-slate-50 p-3"><b className="text-ink">Global</b> — buyers from the countries you switch on can buy. Sellers stay in Ethiopia with Birr prices; buyers abroad also see an estimate in their currency and pay through a <b>live</b> gateway.</li>
        </ul>
        <Form method="post" className="mt-4 flex flex-wrap items-end gap-3">
          <input type="hidden" name="intent" value="mode" />
          <input type="hidden" name="mode" value={global ? "local" : "global"} />
          <label className="flex-1 text-sm font-semibold text-ink">Reason (audit log)
            <input name="reason" required minLength={5} maxLength={300} className={`${field} mt-1 w-full`} placeholder={global ? "e.g. Back to Ethiopia only for now" : "e.g. Opening to buyers abroad"} />
          </label>
          <button disabled={busy || !ready} className={`rounded-full px-6 py-2 font-semibold text-white disabled:opacity-50 ${global ? "bg-slate-700" : "bg-brand-700"}`}>
            {global ? "Switch to Local (Ethiopia)" : "Switch to Global"}
          </button>
        </Form>
      </section>

      <section className="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-lg font-bold text-ink">Live payments for buyers abroad</h2>
        <p className="mt-1 text-sm text-slate-600">
          A gateway counts only when it is <b>switched on in Live mode</b> (Admin → Payment gateways), its secret keys are set in Cloudflare, and the payment server secret is set.
          Until then Global shows “PROTOTYPE — payment method not configured” at the top and bottom of every page and buyers abroad can't check out.
          Buyers abroad also need Payments & fees → “pay through Marzeneb”.
        </p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-3">
          {gateways.map((g) => {
            const ok = live.includes(g.name);
            return (
              <li key={g.name} className={`rounded-xl p-3 text-sm ring-1 ${ok ? "bg-green-50 ring-green-200" : "bg-slate-50 ring-slate-200"}`}>
                <p className="font-bold text-ink">{ok ? "✅" : "⚪"} {GATEWAY_NAME[g.name] ?? g.name}</p>
                <p className="text-xs text-slate-600">{g.enabled ? "On" : "Off"} · {g.mode === "live" ? "Live" : "Test"} · keys {g.keys ? "set" : "missing"}</p>
              </li>
            );
          })}
        </ul>
        {!serverSecret && <p className="mt-2 text-xs text-red-700">PAYMENT_SERVER_SECRET is not set in Cloudflare.</p>}
        <a href="/admin/gateways" className="mt-3 inline-block text-sm font-semibold text-brand-700 underline">Payment gateways →</a>
      </section>

      <section className="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-lg font-bold text-ink">Countries ({info.openCountries.length} on)</h2>
        <p className="mt-1 text-sm text-slate-600">
          {global ? "Switched-off countries see “not available in your country yet — coming soon” and can only browse." : "These take effect when you switch to Global. In Local mode only Ethiopia can buy."}
        </p>
        <Form method="post" className="mt-3 space-y-3">
          <input type="hidden" name="intent" value="country" />
          <div className="flex flex-wrap gap-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search countries…" aria-label="Search countries" className={`${field} flex-1`} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyOn} onChange={(e) => setOnlyOn(e.target.checked)} /> Only switched on</label>
          </div>
          <input name="reason" required minLength={5} maxLength={300} placeholder="Reason for the change (audit log), e.g. Kenya launch" className={`${field} w-full`} />
          <ul className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto rounded-xl ring-1 ring-slate-200">
            {countries.map((c) => (
              <li key={c.code} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="text-lg">{flag(c.code)}</span>
                <span className="flex-1">{c.name} <span className="text-xs text-slate-400">{c.code} · {CURRENCY_BY_COUNTRY[c.code] ?? "USD"}</span></span>
                {c.code === "ET" ? (
                  <span className="text-xs font-semibold text-green-700">Always on</span>
                ) : (
                  <button name="country" value={`${c.code}:${c.on ? "off" : "on"}`} disabled={busy || !ready}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${c.on ? "bg-green-700 text-white" : "bg-slate-100 text-slate-700"}`}>
                    {c.on ? "On — switch off" : "Off — switch on"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Form>
      </section>

      <section className="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-lg font-bold text-ink">Exchange rates (for estimates)</h2>
        <p className="mt-1 text-sm text-slate-600">
          How many birr 1 unit costs. Buyers abroad see “≈ $12.40” next to Birr prices. Countries without a rate see US dollars (if set). Payment is still taken as the gateway charges it. Leave empty and save to remove.
        </p>
        <ul className="mt-3 space-y-2">
          {currencies.map((cur) => (
            <li key={cur}>
              <Form method="post" className="flex flex-wrap items-center gap-2 text-sm">
                <input type="hidden" name="intent" value="rate" />
                <input type="hidden" name="currency" value={cur} />
                <span className="w-16 font-bold text-ink">1 {cur} =</span>
                <input name="rate" defaultValue={info.rates[cur] ?? ""} inputMode="decimal" placeholder="e.g. 155.5" aria-label={`Birr per ${cur}`} className={`${field} w-28`} />
                <span>ETB</span>
                <input name="reason" required minLength={5} maxLength={300} placeholder="Reason, e.g. NBE rate today" className={`${field} flex-1`} />
                <button disabled={busy || !ready} className="rounded-full bg-brand-700 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Save</button>
              </Form>
            </li>
          ))}
        </ul>
      </section>
    </AdminShell>
  );
}
