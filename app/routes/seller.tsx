import { data, useSearchParams } from "react-router";
import type { Route } from "./+types/seller";
import { SiteHeader } from "../components/SiteHeader";
import { VerifiedBadge } from "../components/VerifiedBadge";
import { requireUser } from "../modules/auth/session.server";
import { getMyStore } from "../modules/catalog/stores.server";
import { storeInitials } from "../modules/catalog/store-utils";
import { getPaymentSettings } from "../modules/payments/settings.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Seller dashboard — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const [{ data: profile }, store] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    getMyStore(supabase, user.id),
  ]);

  let listingCounts = { active: 0, draft: 0, paused: 0 };
  let ordersToFulfil = 0;
  let paymentsToCheck = 0;
  let accountCount = 0;
  const settings = await getPaymentSettings(supabase);
  if (store) {
    const [{ data: rows }, { count }, { count: reported }, { count: accounts }] = await Promise.all([
      supabase.from("listings").select("status").eq("store_id", store.id),
      supabase.from("seller_orders").select("id", { count: "exact", head: true }).eq("store_id", store.id).in("status", ["paid", "processing"]),
      supabase.from("seller_orders").select("id", { count: "exact", head: true }).eq("store_id", store.id).eq("status", "awaiting_payment").eq("direct_status", "reported"),
      supabase.from("seller_payment_accounts").select("id", { count: "exact", head: true }).eq("store_id", store.id),
    ]);
    paymentsToCheck = reported ?? 0;
    accountCount = accounts ?? 0;
    for (const row of rows ?? []) {
      if (row.status in listingCounts) listingCounts[row.status as keyof typeof listingCounts]++;
    }
    ordersToFulfil = count ?? 0;
  }

  return data(
    { displayName: profile?.display_name ?? user.email ?? "Seller", store, listingCounts, ordersToFulfil, paymentsToCheck, accountCount, mode: settings.mode },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const VERIFICATION_LABEL = {
  unverified: "Not verified yet",
  pending: "Verification pending",
  verified: "Verified seller",
  rejected: "Verification not approved",
} as const;

export default function SellerDashboard({ loaderData }: Route.ComponentProps) {
  const { displayName, store, listingCounts, ordersToFulfil, paymentsToCheck, accountCount, mode } = loaderData;
  const [params] = useSearchParams();

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12">
        <p className="text-sm font-semibold uppercase tracking-wider text-gold-700">Seller dashboard</p>

        {!store ? (
          <section className="mt-4 rounded-2xl border border-brand-100 bg-white p-8 text-center">
            <p className="text-5xl" aria-hidden="true">🏪</p>
            <h1 className="mt-4 text-3xl font-bold text-ink">Open your free store</h1>
            <p className="mx-auto mt-2 max-w-md text-slate-600">
              Sell physical products, digital products or services to buyers across Ethiopia. Listing is free.
            </p>
            <a
              href="/seller/store"
              className="mt-6 inline-block rounded-full bg-gold-400 px-8 py-3 font-semibold text-ink hover:bg-gold-300"
            >
              Open my store
            </a>
          </section>
        ) : (
          <>
            {params.get("created") === "1" && (
              <p role="status" className="mt-4 rounded-xl bg-brand-50 p-4 text-sm text-brand-800">
                🎉 Your store is open! Share your store link with customers.
              </p>
            )}
            {store.status === "suspended" && (
              <p className="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-800">
                Your store is suspended and hidden from buyers. Contact support for help.
              </p>
            )}

            <section className="mt-4 overflow-hidden rounded-2xl border border-brand-100 bg-white">
              <div className="h-20 bg-brand-700" />
              <div className="flex flex-wrap items-end justify-between gap-4 px-6 pb-6">
                <div className="flex items-end gap-4">
                  <span className="-mt-8 flex h-16 w-16 items-center justify-center rounded-2xl border-4 border-white bg-gold-400 text-lg font-bold text-ink">
                    {storeInitials(store.name)}
                  </span>
                  <div>
                    <h1 className="flex items-center gap-1 text-2xl font-bold text-ink">
                      {store.name}
                      {store.verification_status === "verified" && <VerifiedBadge />}
                    </h1>
                    <p className="text-sm text-slate-600">
                      {store.city ?? "—"} · {VERIFICATION_LABEL[store.verification_status]}
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <a
                    href={`/store/${store.slug}`}
                    className="rounded-full border border-brand-700 px-5 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50"
                  >
                    View public page
                  </a>
                  <a
                    href="/seller/store"
                    className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600"
                  >
                    Edit store
                  </a>
                </div>
              </div>
            </section>

            {mode === "direct" && accountCount === 0 && (
              <a href="/seller/payment-accounts" className="mt-6 flex items-center justify-between rounded-2xl bg-red-50 p-5 text-red-800 ring-1 ring-red-200 hover:ring-red-300">
                <span className="font-semibold">⚠️ Add your telebirr or bank account — buyers pay you directly and can't check out until you do</span>
                <span aria-hidden="true">→</span>
              </a>
            )}
            {paymentsToCheck > 0 && (
              <a href="/seller/orders?tab=awaiting" className="mt-6 flex items-center justify-between rounded-2xl bg-gold-400 p-5 text-ink hover:bg-gold-300">
                <span className="font-semibold">💰 {paymentsToCheck} payment{paymentsToCheck === 1 ? "" : "s"} to check — buyers say they paid you</span>
                <span aria-hidden="true">→</span>
              </a>
            )}

            <a
              href="/seller/orders"
              className={`mt-6 flex items-center justify-between rounded-2xl p-5 ${
                ordersToFulfil > 0 ? "bg-gold-400 text-ink hover:bg-gold-300" : "border border-brand-100 bg-white text-ink hover:border-gold-300"
              }`}
            >
              <span className="font-semibold">
                📦 {ordersToFulfil > 0 ? `${ordersToFulfil} order${ordersToFulfil === 1 ? "" : "s"} to fulfil` : "Orders"}
              </span>
              <span aria-hidden="true">→</span>
            </a>

            <a
              href="/seller/analytics"
              className="mt-3 flex items-center justify-between rounded-2xl border border-brand-100 bg-white p-5 text-ink hover:border-gold-300"
            >
              <span className="font-semibold">📈 Analytics · views, sales and where buyers come from</span>
              <span aria-hidden="true">→</span>
            </a>

            <a
              href="/seller/reviews"
              className="mt-3 flex items-center justify-between rounded-2xl border border-brand-100 bg-white p-5 text-ink hover:border-gold-300"
            >
              <span className="font-semibold">
                ⭐ Reviews
                {store.review_count > 0
                  ? ` · ${(Math.round((store.rating_sum * 10) / store.review_count) / 10).toFixed(1)} average from ${store.review_count}`
                  : " · none yet"}
              </span>
              <span aria-hidden="true">→</span>
            </a>

            <a
              href="/seller/payment-accounts"
              className="mt-3 flex items-center justify-between rounded-2xl border border-brand-100 bg-white p-5 text-ink hover:border-gold-300"
            >
              <span className="font-semibold">💳 Payment accounts{accountCount > 0 ? ` · ${accountCount}` : ""}</span>
              <span aria-hidden="true">→</span>
            </a>

            <a
              href="/seller/pickup"
              className="mt-3 flex items-center justify-between rounded-2xl border border-brand-100 bg-white p-5 text-ink hover:border-gold-300"
            >
              <span className="font-semibold">📍 Pickup point for couriers</span>
              <span aria-hidden="true">→</span>
            </a>

            <a
              href="/seller/coupons"
              className="mt-3 flex items-center justify-between rounded-2xl border border-brand-100 bg-white p-5 text-ink hover:border-gold-300"
            >
              <span className="font-semibold">🏷️ Discount codes</span>
              <span aria-hidden="true">→</span>
            </a>
            {store.verification_status !== "verified" && (
              <a
                href="/seller/verification"
                className="mt-3 flex items-center justify-between rounded-2xl border border-gold-300 bg-gold-50 p-5 text-ink hover:border-gold-400"
              >
                <span className="font-semibold">
                  ✓ {store.verification_status === "pending" ? "Verification in review" : "Get the Verified badge"}
                </span>
                <span aria-hidden="true">→</span>
              </a>
            )}
            <a
              href="/disputes"
              className="mt-3 flex items-center justify-between rounded-2xl border border-brand-100 bg-white p-5 text-ink hover:border-gold-300"
            >
              <span className="font-semibold">⚖️ Disputes about my store</span>
              <span aria-hidden="true">→</span>
            </a>
            <a
              href="/seller/promotions"
              className="mt-3 flex items-center justify-between rounded-2xl border border-brand-100 bg-white p-5 text-ink hover:border-gold-300"
            >
              <span className="font-semibold">📣 Promote listings</span>
              <span aria-hidden="true">→</span>
            </a>
            <a
              href="/seller/banners"
              className="mt-3 flex items-center justify-between rounded-2xl border border-brand-100 bg-white p-5 text-ink hover:border-gold-300"
            >
              <span className="font-semibold">🖼️ Home page banner ads</span>
              <span aria-hidden="true">→</span>
            </a>
            <a
              href="/seller/videos"
              className="mt-3 flex items-center justify-between rounded-2xl border border-brand-100 bg-white p-5 text-ink hover:border-gold-300"
            >
              <span className="font-semibold">🎬 My videos (YouTube / TikTok)</span>
              <span aria-hidden="true">→</span>
            </a>

            <section className="mt-6 grid gap-4 sm:grid-cols-3">
              {(
                [
                  ["Active listings", listingCounts.active],
                  ["Drafts", listingCounts.draft],
                  ["Paused", listingCounts.paused],
                ] as const
              ).map(([label, count]) => (
                <div key={label} className="rounded-2xl border border-brand-100 bg-white p-5">
                  <p className="text-sm text-slate-600">{label}</p>
                  <p className="mt-1 text-3xl font-bold text-brand-700">{count}</p>
                </div>
              ))}
            </section>

            <section className="mt-6 flex flex-wrap gap-3">
              <a
                href="/seller/listings/new"
                className="rounded-full bg-gold-400 px-6 py-3 font-semibold text-ink hover:bg-gold-300"
              >
                + Add listing
              </a>
              <a
                href="/seller/listings"
                className="rounded-full border border-brand-700 px-6 py-3 font-semibold text-brand-700 hover:bg-brand-50"
              >
                Manage listings
              </a>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
