import { useState } from "react";
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.coupons";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { couponState, describeDiscount, readCouponForm, type CouponFormErrors, type CouponRow } from "../modules/shop/coupon-form";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Discount codes — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const COLUMNS =
  "id, code, kind, percent_off, amount_off_minor, min_subtotal_minor, starts_at, ends_at, max_uses, max_uses_per_buyer, times_used, is_active, created_at";
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/seller/coupons", { headers });
  const store = await requireMyStore(supabase, user.id, headers);
  const { data: rows } = await supabase
    .from("coupons")
    .select(COLUMNS)
    .eq("store_id", store.id)
    .order("created_at", { ascending: false });
  return data(
    { headerUser, store: { name: store.name }, coupons: (rows as CouponRow[] | null) ?? [] },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "create") {
    const { values, record, errors } = readCouponForm(form);
    if (Object.keys(errors).length) return data({ intent, values, errors, message: "" }, { status: 400, headers });
    const { error } = await supabase.from("coupons").insert({ ...record, store_id: store.id });
    if (error) {
      const text = error.message.includes("coupons_store_id_code_key")
        ? "You already have a code with this name."
        : error.message.includes("TOO_MANY_COUPONS")
          ? "A store can have at most 100 codes. Switch off old ones you don't need."
          : "The code couldn't be saved. Please check the details.";
      return data({ intent, values, errors: { form: text } as CouponFormErrors, message: "" }, { status: 400, headers });
    }
    return data({ intent, values: null, errors: {} as CouponFormErrors, message: `✅ Code ${record.code} created. Share it with your customers!` }, { headers });
  }

  if (intent === "on" || intent === "off") {
    const id = String(form.get("id") ?? "");
    if (!UUID.test(id)) return data({ intent, values: null, errors: {} as CouponFormErrors, message: "" }, { status: 400, headers });
    // Row-level security makes sure it's this seller's code
    await supabase.from("coupons").update({ is_active: intent === "on" }).eq("id", id).eq("store_id", store.id);
    return data({ intent, values: null, errors: {} as CouponFormErrors, message: intent === "on" ? "Code switched on." : "Code switched off." }, { headers });
  }
  return data({ intent, values: null, errors: {} as CouponFormErrors, message: "" }, { status: 400, headers });
}

const inputClass =
  "mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100";

function Err({ text }: { text?: string }) {
  return text ? <p className="mt-1 text-xs text-red-700">{text}</p> : null;
}

export default function SellerCoupons({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, store, coupons } = loaderData;
  const busy = useNavigation().state === "submitting";
  const errors = (actionData?.intent === "create" ? actionData.errors : {}) as CouponFormErrors;
  const v = actionData?.intent === "create" ? actionData.values : null;
  const [kind, setKind] = useState<"percent" | "fixed">(v?.kind === "fixed" ? "fixed" : "percent");
  const created = actionData?.intent === "create" && !!actionData.message;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10">
        <a href="/seller" className="text-sm font-semibold text-brand-700">← Seller dashboard</a>
        <h1 className="mt-3 text-3xl font-bold text-ink">🏷️ Discount codes</h1>
        <p className="mt-2 text-slate-600">
          Create codes for <strong>{store.name}</strong>. Buyers type them at checkout; they only work on your items.
        </p>

        {actionData?.message && (
          <p role="status" className="mt-4 rounded-xl bg-brand-50 p-3 text-sm text-brand-800">{actionData.message}</p>
        )}

        <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_360px]">
          {/* List */}
          <section>
            {coupons.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
                <p className="text-4xl" aria-hidden="true">🏷️</p>
                <p className="mt-3 font-semibold text-ink">No codes yet</p>
                <p className="mt-1 text-sm text-slate-600">Create your first code — for example <strong>WELCOME10</strong> for 10% off.</p>
              </div>
            ) : (
              <ul className="space-y-3">
                {coupons.map((c) => {
                  const st = couponState(c);
                  return (
                    <li key={c.id} className="rounded-2xl bg-white p-4 ring-1 ring-brand-100">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <span className="rounded-lg border-2 border-dashed border-gold-400 bg-gold-50 px-3 py-1 font-mono text-lg font-bold tracking-wider text-ink">{c.code}</span>
                          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${st.className}`}>{st.label}</span>
                        </div>
                        <Form method="post">
                          <input type="hidden" name="id" value={c.id} />
                          {c.is_active ? (
                            <button name="intent" value="off" className="rounded-full border border-slate-300 px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Switch off</button>
                          ) : (
                            <button name="intent" value="on" className="rounded-full border border-brand-700 px-4 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50">Switch on</button>
                          )}
                        </Form>
                      </div>
                      <p className="mt-2 text-sm font-semibold text-brand-800">{describeDiscount(c)}</p>
                      <p className="mt-1 text-xs text-slate-600">
                        {c.min_subtotal_minor > 0 ? `Min. order ${formatMoney({ amountMinor: c.min_subtotal_minor, currency: "ETB" })} · ` : ""}
                        Used {c.times_used}{c.max_uses !== null ? ` of ${c.max_uses}` : ""} time{c.times_used === 1 ? "" : "s"} ·{" "}
                        {c.max_uses_per_buyer} per buyer
                        {c.ends_at ? ` · ends ${formatDateTime(c.ends_at)}` : " · no end date"}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Create */}
          <Form key={created ? actionData?.message : "form"} method="post" className="h-fit space-y-4 rounded-2xl bg-white p-5 ring-1 ring-brand-100" noValidate>
            <input type="hidden" name="intent" value="create" />
            <h2 className="text-lg font-bold text-ink">New code</h2>
            {errors.form && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{errors.form}</p>}

            <div>
              <label htmlFor="code" className="text-sm font-semibold text-ink">Code</label>
              <input id="code" name="code" required maxLength={20} defaultValue={v?.code} placeholder="SAVE10" autoComplete="off"
                className={`${inputClass} font-mono uppercase tracking-wider`} aria-invalid={Boolean(errors.code)} />
              <Err text={errors.code} />
            </div>

            <fieldset>
              <legend className="text-sm font-semibold text-ink">Discount</legend>
              <div className="mt-1 flex gap-2">
                {(["percent", "fixed"] as const).map((k) => (
                  <label key={k} className={`flex-1 cursor-pointer rounded-xl border px-3 py-2 text-center text-sm font-semibold ${kind === k ? "border-brand-700 bg-brand-50 text-brand-800" : "border-brand-200 text-slate-600"}`}>
                    <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="sr-only" />
                    {k === "percent" ? "% Percent" : "Birr amount"}
                  </label>
                ))}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <input id="amount" name="amount" inputMode="decimal" defaultValue={v?.amountText} placeholder={kind === "percent" ? "10" : "200"}
                  aria-label={kind === "percent" ? "Percent off" : "Birr off"} className={inputClass} aria-invalid={Boolean(errors.amount)} />
                <span className="mt-1 text-sm font-semibold text-slate-600">{kind === "percent" ? "%" : "ETB"}</span>
              </div>
              <Err text={errors.amount} />
            </fieldset>

            <div>
              <label htmlFor="minSubtotal" className="text-sm font-semibold text-ink">Minimum order <span className="font-normal text-slate-500">(optional, ETB)</span></label>
              <input id="minSubtotal" name="minSubtotal" inputMode="decimal" defaultValue={v?.minText} placeholder="e.g. 1000" className={inputClass} />
              <Err text={errors.minSubtotal} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="maxUses" className="text-sm font-semibold text-ink">Total uses</label>
                <input id="maxUses" name="maxUses" inputMode="numeric" defaultValue={v?.maxUsesText} placeholder="No limit" className={inputClass} />
                <Err text={errors.maxUses} />
              </div>
              <div>
                <label htmlFor="perBuyer" className="text-sm font-semibold text-ink">Per buyer</label>
                <select id="perBuyer" name="perBuyer" defaultValue={v?.perBuyerText ?? "1"} className={inputClass}>
                  {[1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                <Err text={errors.perBuyer} />
              </div>
            </div>

            <div>
              <label htmlFor="endsOn" className="text-sm font-semibold text-ink">Last day <span className="font-normal text-slate-500">(optional)</span></label>
              <input id="endsOn" name="endsOn" type="date" defaultValue={v?.endsOn} className={inputClass} />
              <Err text={errors.endsOn} />
            </div>

            <p className="text-xs text-slate-500">At least 1 birr always stays to pay for each order. Codes can't be edited after creating — switch one off and make a new one instead.</p>
            <button disabled={busy} className="w-full rounded-full bg-brand-700 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
              {busy ? "Saving…" : "Create code"}
            </button>
          </Form>
        </div>
      </main>
    </div>
  );
}
