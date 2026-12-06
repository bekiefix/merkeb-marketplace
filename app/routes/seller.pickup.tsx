import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/seller.pickup";
import { SiteHeader } from "../components/SiteHeader";
import { MapPicker } from "../components/DeliveryMap";
import { requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { getDeliverySettings } from "../modules/delivery/delivery.server";
import { readPoint } from "../modules/delivery/delivery";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Pickup point — Seller — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const [{ data: pickup }, settings, { data: profile }] = await Promise.all([
    supabase.from("store_pickup_locations").select("lat, lng, note").eq("store_id", store.id).maybeSingle(),
    getDeliverySettings(supabase),
    supabase.from("profiles").select("display_name, phone").eq("id", user.id).maybeSingle(),
  ]);
  return data(
    { displayName: profile?.display_name ?? "Seller", hasPhone: !!profile?.phone, pickup: pickup as { lat: number; lng: number; note: string | null } | null, enabled: settings.enabled },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const point = readPoint(form, "pickup");
  if (!point) return data({ ok: false, message: "Tap the map to set your pickup point (inside Ethiopia)." }, { status: 400, headers });
  const note = String(form.get("note") ?? "").trim().slice(0, 200);
  const { error } = await supabase.rpc("seller_set_pickup_location", { lat: point.lat, lng: point.lng, note: note || null });
  return data(
    error ? { ok: false, message: "Couldn't save. Please try again." } : { ok: true, message: "Pickup point saved. Buyers can now choose a Marzeneb courier for your items." },
    { headers },
  );
}

export default function SellerPickup({ loaderData, actionData }: Route.ComponentProps) {
  const { displayName, hasPhone, pickup, enabled } = loaderData;
  const busy = useNavigation().state === "submitting";
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/seller" className="text-sm font-semibold text-brand-700">← Seller dashboard</a>
        <h1 className="mt-3 text-3xl font-bold text-ink">📍 Pickup point for couriers</h1>
        <p className="mt-2 text-slate-600">
          Where Marzeneb couriers collect your orders. Only couriers carrying your orders, your buyers' delivery fee
          calculation and Marzeneb staff use it — it is not shown on your public store page.
        </p>
        {!enabled && <p className="mt-4 rounded-xl bg-slate-100 p-4 text-sm text-slate-700">Courier delivery is not switched on by Marzeneb yet. You can already set your point.</p>}
        {!hasPhone && <p className="mt-4 rounded-xl bg-gold-50 p-4 text-sm text-gold-900">Add your phone number in <a href="/account" className="font-semibold underline">your account</a> so couriers can call you.</p>}
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}
        <Form method="post" className="mt-6 space-y-4 rounded-2xl border border-brand-100 bg-white p-6">
          <MapPicker
            name="pickup"
            initial={pickup}
            texts={{ useMyLocation: "📍 Use my current location", locating: "Finding you…", noLocation: "Location is not available — tap the map instead.", mapLabel: "Map: tap to set your pickup point" }}
          />
          <div>
            <label htmlFor="note" className="block text-sm font-medium text-ink">Directions for the courier (optional)</label>
            <input id="note" name="note" maxLength={200} defaultValue={pickup?.note ?? ""} placeholder="e.g. Shop 12, ground floor, next to the pharmacy"
              className="mt-1 w-full rounded-xl border border-brand-200 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100" />
          </div>
          <button disabled={busy} className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">{busy ? "Saving…" : "Save pickup point"}</button>
        </Form>
      </main>
    </div>
  );
}
