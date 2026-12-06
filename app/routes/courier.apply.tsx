import { useState } from "react";
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/courier.apply";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import {
  courierErrorText,
  getMyCourier,
  ID_CARD_BUCKET,
  imageProblem,
  PHOTO_BUCKET,
  readCourierForm,
  removeCourierImage,
  uploadCourierImage,
  type CourierFormErrors,
} from "../modules/delivery/delivery.server";
import { VEHICLE_EMOJI, VEHICLES } from "../modules/delivery/delivery";
import { PAYMENT_METHODS } from "../modules/payments/settings";
import { ETHIOPIAN_CITIES } from "../modules/catalog/store-form";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Become a courier — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/courier/apply", { headers });
  const courier = await getMyCourier(supabase, user.id);
  return data({ headerUser, courier }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

export async function action({ request }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const { values: v, errors } = readCourierForm(form);
  const existing = await getMyCourier(supabase, user.id);

  // Approved couriers may only change their phone and tip account
  if (existing && (existing.status === "approved" || existing.status === "suspended")) {
    const contactErrors: CourierFormErrors = {};
    for (const k of ["phone", "payoutMethod", "payoutProvider", "payoutName", "payoutNumber"] as const) if (errors[k]) contactErrors[k] = errors[k];
    if (Object.keys(contactErrors).length) return data({ errors: contactErrors }, { status: 400, headers });
    const { error } = await supabase.rpc("courier_update_contact", {
      phone: v.phone, payout_method: v.payoutMethod, payout_account_name: v.payoutName, payout_account_number: v.payoutNumber,
      payout_provider_name: v.payoutMethod === "other" ? v.payoutProvider : null,
    });
    if (error) return data({ errors: { form: courierErrorText(error.message) } as CourierFormErrors }, { status: 400, headers });
    throw redirect("/courier?updated=1", { headers });
  }

  const idCard = form.get("idCard");
  const photo = form.get("photo");
  const idProblem = imageProblem(idCard, "a photo of your ID card");
  const photoProblem = imageProblem(photo, "a photo of your face");
  if (idProblem) errors.idCard = idProblem;
  if (photoProblem) errors.photo = photoProblem;
  if (Object.keys(errors).length) return data({ errors }, { status: 400, headers });

  const idPath = await uploadCourierImage(supabase, ID_CARD_BUCKET, user.id, idCard as File);
  const photoPath = idPath ? await uploadCourierImage(supabase, PHOTO_BUCKET, user.id, photo as File) : null;
  if (!idPath || !photoPath) {
    await removeCourierImage(supabase, ID_CARD_BUCKET, idPath);
    return data({ errors: { form: "The photos couldn't be uploaded. Please try again." } as CourierFormErrors }, { status: 400, headers });
  }

  const { error } = await supabase.rpc("courier_apply", {
    full_name: v.fullName, phone: v.phone, city: v.city, vehicle: v.vehicle, id_number: v.idNumber,
    id_card_path: idPath, photo_path: photoPath,
    payout_method: v.payoutMethod, payout_account_name: v.payoutName, payout_account_number: v.payoutNumber,
    payout_provider_name: v.payoutMethod === "other" ? v.payoutProvider : null,
  });
  if (error) {
    await removeCourierImage(supabase, ID_CARD_BUCKET, idPath);
    await removeCourierImage(supabase, PHOTO_BUCKET, photoPath);
    return data({ errors: { form: courierErrorText(error.message) } as CourierFormErrors }, { status: 400, headers });
  }
  // A new application replaces the old photos
  if (existing) {
    await removeCourierImage(supabase, ID_CARD_BUCKET, existing.id_card_path);
    await removeCourierImage(supabase, PHOTO_BUCKET, existing.photo_path);
  }
  throw redirect("/courier?applied=1", { headers });
}

export default function CourierApply({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, courier } = loaderData;
  const errors: CourierFormErrors = actionData?.errors ?? {};
  const busy = useNavigation().state === "submitting";
  const contactOnly = courier?.status === "approved" || courier?.status === "suspended";
  const [method, setMethod] = useState(courier?.payout_method ?? "telebirr");
  const input = (bad?: string) =>
    `mt-1 w-full rounded-xl border bg-white px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100 ${bad ? "border-red-400" : "border-brand-200"}`;
  const field = (name: keyof CourierFormErrors, label: string, el: React.ReactNode, hint?: string) => (
    <div>
      <label htmlFor={name} className="block text-sm font-medium text-ink">{label}</label>
      {el}
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      {errors[name] && <p className="mt-1 text-xs text-red-700">{errors[name]}</p>}
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/courier" className="text-sm font-semibold text-brand-700">← Courier dashboard</a>
        <h1 className="mt-3 text-3xl font-bold text-ink">{contactOnly ? "Phone and tip account" : "🛵 Become a Marzeneb courier"}</h1>
        {!contactOnly && (
          <p className="mt-2 text-slate-600">
            Pick up orders from sellers and deliver them to buyers. You earn the delivery fee (paid to you by the buyer on
            arrival) and tips. Marzeneb staff check your ID before you can take jobs.
          </p>
        )}
        {courier?.status === "rejected" && courier.review_note && (
          <p className="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-800">Your last application was not approved: “{courier.review_note}”. Fix it and send again.</p>
        )}

        <Form method="post" encType="multipart/form-data" className="mt-6 space-y-6 rounded-2xl border border-brand-100 bg-white p-6" noValidate>
          {errors.form && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{errors.form}</p>}

          {!contactOnly && (
            <fieldset className="space-y-4">
              <legend className="font-semibold text-ink">About you</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                {field("fullName", "Full name (as on your ID)", <input id="fullName" name="fullName" defaultValue={courier?.full_name} maxLength={80} autoComplete="name" className={input(errors.fullName)} />)}
                {field("city", "City where you deliver", <>
                  <input id="city" name="city" list="courier-cities" defaultValue={courier?.city} maxLength={80} className={input(errors.city)} />
                  <datalist id="courier-cities">{ETHIOPIAN_CITIES.map((c) => <option key={c} value={c} />)}</datalist>
                </>)}
              </div>
              {field("vehicle", "How do you deliver?", (
                <div className="mt-1 flex flex-wrap gap-2">
                  {VEHICLES.map((v) => (
                    <label key={v} className="flex items-center gap-2 rounded-full border border-brand-200 px-4 py-2 text-sm capitalize has-[:checked]:border-brand-700 has-[:checked]:bg-brand-50">
                      <input type="radio" name="vehicle" value={v} defaultChecked={(courier?.vehicle ?? "motorbike") === v} />
                      {VEHICLE_EMOJI[v]} {v}
                    </label>
                  ))}
                </div>
              ))}
            </fieldset>
          )}

          {field("phone", "Phone number (buyers and sellers call you)", <input id="phone" name="phone" type="tel" defaultValue={courier?.phone} autoComplete="tel" className={input(errors.phone)} />)}

          {!contactOnly && (
            <fieldset className="space-y-4">
              <legend className="font-semibold text-ink">ID check</legend>
              <p className="rounded-xl bg-gold-50 p-3 text-sm text-gold-900">
                🧪 <strong>Test version:</strong> upload a <em>sample</em> ID card (for example a paper with the words "TEST ID")
                — never a real ID while Marzeneb is a prototype. Only you and Marzeneb staff can open the ID card photo.
                Buyers and sellers of your deliveries see your face photo, name, phone and the last 4 digits of the ID number.
              </p>
              {field("idNumber", "ID number (Fayda, kebele ID, passport or driving licence)", <input id="idNumber" name="idNumber" maxLength={30} dir="ltr" autoComplete="off" className={input(errors.idNumber)} />, courier ? "Enter it again for security." : undefined)}
              <div className="grid gap-4 sm:grid-cols-2">
                {field("idCard", "Photo of your ID card", <input id="idCard" name="idCard" type="file" accept="image/jpeg,image/png,image/webp" className="mt-1 block w-full text-sm" />, "JPG, PNG or WebP, max 5 MB")}
                {field("photo", "Clear photo of your face", <input id="photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="user" className="mt-1 block w-full text-sm" />, "Buyers see this to recognise you")}
              </div>
            </fieldset>
          )}

          <fieldset className="space-y-4">
            <legend className="font-semibold text-ink">Account for tips</legend>
            <p className="text-sm text-slate-600">Buyers and sellers of your deliveries see this so they can send you a tip.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {field("payoutMethod", "Bank or wallet", (
                <select id="payoutMethod" name="payoutMethod" value={method} onChange={(e) => setMethod(e.currentTarget.value)} className={input(errors.payoutMethod)}>
                  {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              ))}
              {method === "other" && field("payoutProvider", "Bank or wallet name", <input id="payoutProvider" name="payoutProvider" defaultValue={courier?.payout_provider_name ?? ""} maxLength={60} className={input(errors.payoutProvider)} />)}
              {field("payoutNumber", "Phone or account number", <input id="payoutNumber" name="payoutNumber" defaultValue={courier?.payout_account_number} inputMode="numeric" dir="ltr" maxLength={40} className={input(errors.payoutNumber)} />)}
              {field("payoutName", "Name on the account", <input id="payoutName" name="payoutName" defaultValue={courier?.payout_account_name} maxLength={80} className={input(errors.payoutName)} />)}
            </div>
          </fieldset>

          <button disabled={busy} className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
            {busy ? "Sending…" : contactOnly ? "Save" : courier ? "Send application again" : "Send application"}
          </button>
        </Form>
      </main>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Something went wrong</h1>
      <a href="/courier" className="mt-6 font-semibold text-brand-700">← Courier dashboard</a>
    </div>
  );
}
