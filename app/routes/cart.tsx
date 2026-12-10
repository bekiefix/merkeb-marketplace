import { data, Form, redirect, useNavigation } from "react-router";
import { useT, useTx } from "../i18n/useT";
import type { Route } from "./+types/cart";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { VerifiedBadge } from "../components/VerifiedBadge";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { addToCart, getCart, removeCartItem, updateCartQuantity } from "../modules/shop/cart.server";
import { formatMoney } from "../lib/money";
import { getMarket } from "../modules/market/market.server";
import { ApproxPrice, useMarket } from "../components/Market";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Your cart — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/cart", { headers });
  const cart = await getCart(supabase, user.id);
  return data({ headerUser, cart }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function action({ request }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "add") {
    // Buying is only possible where Marzeneb works (and abroad only with a live gateway)
    if (!(await getMarket(request)).canBuy) return data({ ok: false, message: "market.cant_buy" }, { status: 403, headers });
    const listingId = String(form.get("listingId") ?? "");
    if (!UUID.test(listingId)) return data({ ok: false, message: "shop.unknown_item" }, { status: 400, headers });
    const result = await addToCart(supabase, user.id, listingId, Number(form.get("quantity") ?? 1));
    return data(result.ok ? { ok: true, message: "shop.added" } : result, { headers });
  }

  const itemId = String(form.get("itemId") ?? "");
  if (!UUID.test(itemId)) return data({ ok: false, message: "shop.unknown_item" }, { status: 400, headers });
  if (intent === "update") {
    const ok = await updateCartQuantity(supabase, itemId, Number(form.get("quantity")));
    return data({ ok, message: ok ? "shop.qty_updated" : "shop.qty_failed" }, { headers });
  }
  if (intent === "remove") {
    const ok = await removeCartItem(supabase, itemId);
    return data({ ok, message: ok ? "shop.removed" : "shop.remove_failed" }, { headers });
  }
  return data({ ok: false, message: "shop.unknown_action" }, { status: 400, headers });
}

export default function CartPage({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, cart } = loaderData;
  const navigation = useNavigation();
  const busyItem = navigation.state !== "idle" ? navigation.formData?.get("itemId") : null;
  const empty = cart.groups.length === 0 && cart.unavailable.length === 0;
  const t = useT();
  const market = useMarket();
  const tx = useTx();

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10">
        <h1 className="text-3xl font-bold text-ink">{t("cart.title")}</h1>
        {actionData?.message && (
          <p role="status" className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>
            {tx(actionData.message)}
          </p>
        )}

        {empty ? (
          <div className="mt-8 rounded-2xl border border-dashed border-brand-200 bg-white p-10 text-center">
            <p className="text-4xl" aria-hidden="true">🛒</p>
            <p className="mt-3 font-semibold text-ink">{t("cart.empty")}</p>
            <a href="/" className="mt-4 inline-block rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600">
              {t("home.start_shopping")}
            </a>
          </div>
        ) : (
          <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_320px]">
            <div className="space-y-6">
              {cart.unavailable.length > 0 && (
                <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
                  <p className="font-semibold">
                    {cart.unavailable.length === 1 ? t("cart.unavailable_one") : t("cart.unavailable", { count: cart.unavailable.length })}
                  </p>
                  {cart.unavailable.map((u) => (
                    <Form key={u.id} method="post" className="mt-2 inline-block">
                      <input type="hidden" name="itemId" value={u.id} />
                      <button name="intent" value="remove" className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-red-700">
                        {t("cart.remove_unavailable")}
                      </button>
                    </Form>
                  ))}
                </div>
              )}

              {/* One box per seller: each becomes a separate order at checkout */}
              {cart.groups.map((group) => (
                <section key={group.store.id} className="overflow-hidden rounded-2xl border border-brand-100 bg-white">
                  <header className="flex items-center justify-between bg-cream px-5 py-3">
                    <a href={`/store/${group.store.slug}`} className="flex items-center gap-1 font-semibold text-ink hover:text-brand-700">
                      🏪 {group.store.name}
                      {group.store.verified && <VerifiedBadge />}
                    </a>
                    <span className="text-sm text-slate-600">{t("cart.subtotal", { amount: formatMoney({ amountMinor: group.subtotalMinor, currency: group.currency }) })}</span>
                  </header>
                  <ul className="divide-y divide-brand-50">
                    {group.lines.map((line) => (
                      <li key={line.id} className={`flex gap-4 p-4 ${busyItem === line.id ? "opacity-50" : ""}`}>
                        <a href={line.href} className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-brand-50">
                          {line.imageUrl && <img src={line.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />}
                        </a>
                        <div className="min-w-0 flex-1">
                          <a href={line.href} className="line-clamp-2 font-semibold text-ink hover:text-brand-700">
                            {line.title}
                          </a>
                          <p className="text-sm text-slate-600">{t("cart.each", { price: formatMoney({ amountMinor: line.unitPriceMinor, currency: line.currency }) })}</p>
                          {line.problem && <p className="mt-1 text-sm font-medium text-red-700">{line.problem === "cart.problem_only" ? t("cart.problem_only", { count: line.stock }) : tx(line.problem)}</p>}
                          <div className="mt-2 flex flex-wrap items-center gap-3">
                            {line.department === "physical" ? (
                              <Form method="post" className="flex items-center gap-2 text-sm">
                                <input type="hidden" name="itemId" value={line.id} />
                                <input type="hidden" name="intent" value="update" />
                                <label htmlFor={`q-${line.id}`} className="text-slate-600">
                                  {t("cart.qty")}
                                </label>
                                <select
                                  id={`q-${line.id}`}
                                  name="quantity"
                                  defaultValue={line.quantity}
                                  onChange={(e) => e.currentTarget.form?.requestSubmit()}
                                  className="rounded-lg border border-brand-200 bg-white px-2 py-1"
                                >
                                  {Array.from({ length: Math.max(line.maxQuantity, line.quantity, 1) }, (_, i) => i + 1).map((n) => (
                                    <option key={n} value={n} disabled={n > line.maxQuantity}>
                                      {n}
                                    </option>
                                  ))}
                                </select>
                                <noscript><button className="underline">{t("cart.update")}</button></noscript>
                              </Form>
                            ) : (
                              <span className="text-sm text-slate-500">{line.department === "digital" ? t("cart.digital_qty") : t("cart.service_qty")}</span>
                            )}
                            <Form method="post">
                              <input type="hidden" name="itemId" value={line.id} />
                              <button name="intent" value="remove" className="text-sm font-semibold text-red-700 hover:underline">
                                {t("cart.remove")}
                              </button>
                            </Form>
                          </div>
                        </div>
                        <p className="shrink-0 font-bold text-brand-700">
                          {formatMoney({ amountMinor: line.lineTotalMinor, currency: line.currency })}
                        </p>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            {/* Summary */}
            <aside className="h-fit rounded-2xl border border-brand-100 bg-white p-6 lg:sticky lg:top-24">
              <h2 className="text-lg font-bold text-ink">{t("cart.summary")}</h2>
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate-600">{t("cart.items", { count: cart.itemCount })}</dt>
                  <dd>{formatMoney({ amountMinor: cart.totalMinor, currency: cart.currency })}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-600">{t("cart.sellers")}</dt>
                  <dd>{cart.groups.length}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-600">{t("cart.delivery")}</dt>
                  <dd className="text-slate-500">{t("cart.delivery_arranged")}</dd>
                </div>
              </dl>
              <div className="mt-4 flex justify-between border-t border-brand-100 pt-4 text-lg font-bold">
                <span>{t("common.total")}</span>
                <span className="text-end text-brand-700">{formatMoney({ amountMinor: cart.totalMinor, currency: cart.currency })}<ApproxPrice amountMinor={cart.totalMinor} className="block" /></span>
              </div>
              {market.rate && <p className="mt-1 text-xs text-slate-500">{t("market.approx_note")}</p>}
              {cart.groups.length > 1 && (
                <p className="mt-3 rounded-xl bg-cream p-3 text-xs text-slate-600">
                  {t("cart.split_note", { count: cart.groups.length })}
                </p>
              )}
              {!market.canBuy && <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{t("market.cant_buy")}</p>}
              {cart.hasProblems || cart.groups.length === 0 || !market.canBuy ? (
                <button type="button" disabled className="mt-5 w-full cursor-not-allowed rounded-full bg-brand-200 py-3 font-semibold text-brand-800">
                  {t("cart.checkout")}
                </button>
              ) : (
                <a href="/checkout" className="mt-5 block w-full rounded-full bg-brand-700 py-3 text-center font-semibold text-white hover:bg-brand-600">
                  {t("cart.checkout")}
                </a>
              )}
              {cart.hasProblems && <p className="mt-2 text-xs text-red-700">{t("cart.fix")}</p>}
            </aside>
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
