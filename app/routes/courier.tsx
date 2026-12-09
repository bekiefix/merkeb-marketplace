import { useEffect } from "react";
import { Columns } from "../components/charts";
import { MetricCards, Panel } from "../components/DashboardWidgets";
import { data, Form, redirect, useNavigation, useSearchParams } from "react-router";
import type { Route } from "./+types/courier";
import { useAutoRefresh } from "../components/DeliveryMap";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { courierErrorText, DELIVERY_COLUMNS, getMyCourier, normalizeDelivery, type DeliveryRow } from "../modules/delivery/delivery.server";
import { averageRating, COURIER_STATUS_LABEL, isValidPoint, VEHICLE_EMOJI, type Vehicle } from "../modules/delivery/delivery";
import { methodName } from "../modules/payments/settings";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Courier — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type Job = {
  delivery_id: string; store_name: string; drop_city: string | null; distance_km: number; fee_minor: number;
  item_count: number; opened_at: string; km_from_me: number | null;
};
type Rating = { stars: number; comment: string | null; tip_minor: number; rater_role: string; created_at: string };
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/courier", { headers });
  const courier = await getMyCourier(supabase, user.id);
  let jobs: Job[] = [];
  let mine: DeliveryRow[] = [];
  let ratings: Rating[] = [];
  let owedMinor = 0;
  if (courier?.status === "approved") {
    const url = new URL(request.url);
    const lat = Number(url.searchParams.get("lat"));
    const lng = Number(url.searchParams.get("lng"));
    const near = isValidPoint(lat, lng);
    const [{ data: open }, { data: active }, { data: rated }, { data: owedRows }] = await Promise.all([
      supabase.rpc("courier_open_jobs", near ? { near_lat: lat, near_lng: lng } : {}),
      supabase.from("deliveries").select(DELIVERY_COLUMNS).eq("courier_id", user.id).order("created_at", { ascending: false }).limit(30),
      supabase.from("courier_ratings").select("stars, comment, tip_minor, rater_role, created_at").eq("courier_id", user.id).order("created_at", { ascending: false }).limit(10),
      supabase.from("deliveries").select("fee_minor, tip_minor").eq("courier_id", user.id).eq("payout_status", "owed"),
    ]);
    owedMinor = ((owedRows as { fee_minor: number; tip_minor: number }[] | null) ?? []).reduce((s, r) => s + Number(r.fee_minor) + Number(r.tip_minor), 0);
    jobs = ((open as Job[] | null) ?? []).map((j) => ({ ...j, distance_km: Number(j.distance_km), fee_minor: Number(j.fee_minor), item_count: Number(j.item_count), km_from_me: j.km_from_me === null ? null : Number(j.km_from_me) }));
    mine = ((active as DeliveryRow[] | null) ?? []).map(normalizeDelivery);
    ratings = ((rated as Rating[] | null) ?? []).map((r) => ({ ...r, tip_minor: Number(r.tip_minor) }));
  }
  return data({ headerUser, courier, jobs, mine, ratings, owedMinor, sortedNearMe: isValidPoint(Number(new URL(request.url).searchParams.get("lat")), Number(new URL(request.url).searchParams.get("lng"))) }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const id = String(form.get("deliveryId") ?? "");
  if (form.get("intent") !== "accept" || !UUID.test(id)) return data({ message: "Unknown action." }, { status: 400, headers });
  const { error } = await supabase.rpc("courier_accept_job", { target_delivery: id });
  if (error) return data({ message: courierErrorText(error.message) }, { status: 400, headers });
  throw redirect(`/courier/jobs/${id}`, { headers });
}

const COURIER_BADGE = {
  pending: ["⏳ Application in review", "bg-gold-100 text-gold-900"],
  approved: ["✓ Verified courier", "bg-brand-100 text-brand-800"],
  rejected: ["Not approved", "bg-red-100 text-red-800"],
  suspended: ["⛔ Suspended", "bg-red-100 text-red-800"],
} as const;

export default function CourierDashboard({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, courier, jobs, mine, ratings, owedMinor, sortedNearMe } = loaderData;
  const [params] = useSearchParams();
  const busy = useNavigation().state !== "idle";
  const money = (m: number) => formatMoney({ amountMinor: m, currency: "ETB" });
  const active = mine.filter((d) => ["accepted", "picked_up", "arrived", "delivered"].includes(d.status));
  const done = mine.filter((d) => d.status === "completed");
  const owed = owedMinor;
  useAutoRefresh(courier?.status === "approved", 30000); // new jobs appear without reloading

  // Sort jobs nearest first automatically when the phone already allows location
  useEffect(() => {
    if (sortedNearMe || courier?.status !== "approved" || !navigator.permissions) return;
    navigator.permissions.query({ name: "geolocation" as PermissionName }).then((p) => { if (p.state === "granted") findNearMe(); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const earned = done.reduce((s, d) => s + d.fee_minor, 0);
  const tips = ratings.reduce((s, r) => s + r.tip_minor, 0);

  function findNearMe() {
    navigator.geolocation?.getCurrentPosition(
      (p) => { window.location.href = `/courier?lat=${p.coords.latitude.toFixed(4)}&lng=${p.coords.longitude.toFixed(4)}`; },
      () => alert("Allow location access to sort jobs by distance."),
    );
  }

  return (
    <div className="flex flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:py-8">
        <p className="text-sm font-semibold uppercase tracking-wider text-gold-700">Courier</p>
        {params.get("applied") === "1" && <p role="status" className="mt-4 rounded-xl bg-brand-50 p-4 text-sm text-brand-800">✅ Application sent. Marzeneb staff will check it and notify you.</p>}
        {params.get("updated") === "1" && <p role="status" className="mt-4 rounded-xl bg-brand-50 p-4 text-sm text-brand-800">Saved.</p>}
        {actionData?.message && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-800">{actionData.message}</p>}

        {!courier ? (
          <section className="mt-4 rounded-2xl border border-brand-100 bg-white p-8 text-center">
            <p className="text-5xl" aria-hidden="true">🛵</p>
            <h1 className="mt-4 text-3xl font-bold text-ink">Deliver with Marzeneb</h1>
            <p className="mx-auto mt-2 max-w-md text-slate-600">
              Pick up orders from sellers near you and bring them to buyers. You get the delivery fee from the buyer on arrival, plus tips.
            </p>
            <a href="/courier/apply" className="mt-6 inline-block rounded-full bg-gold-400 px-8 py-3 font-semibold text-ink hover:bg-gold-300">Apply now</a>
          </section>
        ) : (
          <>
            <section className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-brand-100 bg-white p-6">
              <div>
                <h1 className="text-2xl font-bold text-ink">{VEHICLE_EMOJI[courier.vehicle as Vehicle] ?? "🛵"} {courier.full_name}</h1>
                <p className="text-sm text-slate-600">{courier.city} · <span dir="ltr">{courier.phone}</span> · tips to {methodName(courier.payout_method, courier.payout_provider_name)} <span dir="ltr">{courier.payout_account_number}</span></p>
                <p className="mt-1 text-sm text-slate-600">
                  {averageRating(courier.rating_sum, courier.rating_count) ? `★ ${averageRating(courier.rating_sum, courier.rating_count)} from ${courier.rating_count}` : "No ratings yet"} · {courier.deliveries_done} deliveries
                </p>
              </div>
              <div className="flex flex-col items-end gap-2">
                <span className={`rounded-full px-3 py-1 text-xs font-bold ${COURIER_BADGE[courier.status][1]}`}>{COURIER_BADGE[courier.status][0]}</span>
                <a href="/courier/apply" className="text-sm font-semibold text-brand-700 hover:underline">
                  {courier.status === "approved" || courier.status === "suspended" ? "Change phone or tip account" : "Edit application"}
                </a>
              </div>
            </section>

            {courier.status === "pending" && <p className="mt-4 rounded-xl bg-gold-50 p-4 text-sm text-gold-900">Marzeneb staff are checking your ID. You can take jobs once you're approved.</p>}
            {courier.status === "rejected" && <p className="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-800">Not approved: “{courier.review_note}”. <a href="/courier/apply" className="font-semibold underline">Send again</a></p>}
            {courier.status === "suspended" && <p className="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-800">Your courier account is suspended: “{courier.review_note}”. Contact support.</p>}

            {courier.status === "approved" && (
              <>
                <div className="mt-6">
                  <MetricCards items={[
                    { label: "Jobs waiting near you", value: String(jobs.length), icon: "📍", tone: jobs.length > 0 ? "gold" : "brand", href: "#jobs" },
                    { label: "Active deliveries (max 3)", value: String(active.length), icon: "🛵", tone: "blue" },
                    { label: `Fees · last ${done.length} completed`, value: money(earned), icon: "💰", tone: "green" },
                    { label: "Tips (recent)", value: money(tips + done.reduce((s, d) => s + d.tip_minor, 0)), icon: "🎁", tone: "red", hint: owed > 0 ? `Marzeneb owes you ${money(owed)}` : undefined },
                  ]} />
                </div>
                <div className="mt-6">
                  <Panel title="Completed deliveries · last 14 days">
                    <Columns height={150} label="Deliveries" format={(n) => String(n)}
                      rows={Array.from({ length: 14 }, (_, i) => {
                        const day = new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10);
                        return { x: day.slice(5), y: done.filter((d) => d.created_at.slice(0, 10) === day).length };
                      })} />
                  </Panel>
                </div>
                {owed > 0 && (
                  <p className="mt-4 rounded-2xl bg-brand-50 p-4 text-sm text-brand-800">💳 Marzeneb owes you <strong>{money(owed)}</strong> from fees and tips buyers paid online. It will be sent to your {courier.payout_method} account.</p>
                )}

                {active.length > 0 && (
                  <section className="mt-8">
                    <h2 className="text-lg font-bold text-ink">My deliveries</h2>
                    <ul className="mt-3 space-y-3">
                      {active.map((d) => (
                        <li key={d.id}>
                          <a href={`/courier/jobs/${d.id}`} className="flex flex-wrap items-center gap-4 rounded-2xl border border-gold-300 bg-gold-50 p-4 hover:border-gold-400">
                            <span className="flex-1 font-semibold text-ink">{COURIER_STATUS_LABEL[d.status]}</span>
                            <span className="text-sm text-slate-600">{d.distance_km} km · {money(d.fee_minor)}</span>
                            <span aria-hidden="true">→</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <section id="jobs" className="mt-8 scroll-mt-20">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-lg font-bold text-ink">Open jobs</h2>
                    <button type="button" onClick={findNearMe} className="rounded-full border border-brand-700 px-4 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">📍 Nearest to me first</button>
                  </div>
                  {jobs.length === 0 ? (
                    <p className="mt-3 rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center text-sm text-slate-600">No open jobs right now. Check again soon.</p>
                  ) : (
                    <ul className="mt-3 space-y-3">
                      {jobs.map((j) => (
                        <li key={j.delivery_id} className="flex flex-wrap items-center gap-4 rounded-2xl border border-brand-100 bg-white p-4">
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-ink">🏪 {j.store_name} → 🏠 {j.drop_city ?? "Buyer"}</p>
                            <p className="text-sm text-slate-600">
                              {j.distance_km} km trip · {j.item_count} item{j.item_count === 1 ? "" : "s"}
                              {j.km_from_me !== null && <> · pickup {j.km_from_me} km from you</>} · {formatDateTime(j.opened_at)}
                            </p>
                          </div>
                          <span className="text-lg font-bold text-brand-700">{money(j.fee_minor)}</span>
                          <Form method="post">
                            <input type="hidden" name="deliveryId" value={j.delivery_id} />
                            <button name="intent" value="accept" disabled={busy} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">Accept</button>
                          </Form>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-2 text-xs text-slate-500">Exact addresses and phone numbers appear after you accept. Distances are in a straight line.</p>
                </section>

                {ratings.length > 0 && (
                  <section className="mt-8">
                    <h2 className="text-lg font-bold text-ink">Recent ratings</h2>
                    <ul className="mt-3 divide-y divide-brand-50 rounded-2xl border border-brand-100 bg-white text-sm">
                      {ratings.map((r, i) => (
                        <li key={i} className="px-4 py-3">
                          <span className="font-semibold text-gold-700">{"★".repeat(r.stars)}{"☆".repeat(5 - r.stars)}</span>
                          <span className="ms-2 text-slate-500">from the {r.rater_role} · {formatDateTime(r.created_at)}</span>
                          {r.tip_minor > 0 && <span className="ms-2 font-semibold text-brand-700">tip {money(r.tip_minor)}</span>}
                          {r.comment && <p className="mt-1 text-slate-700">“{r.comment}”</p>}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Something went wrong</h1>
      <a href="/" className="mt-6 font-semibold text-brand-700">← Home</a>
    </div>
  );
}
