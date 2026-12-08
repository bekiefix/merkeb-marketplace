// Courier delivery (server-only). Every change goes through a database function.
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_DELIVERY_SETTINGS, DELIVERY_LIMITS, VEHICLES, type DeliverySettings, type DeliveryStatus } from "./delivery";
import { ACCOUNT_NUMBER_PATTERN, isPaymentMethod, parseBirr } from "../payments/settings";
import { normalizePhone } from "../auth/profile";

export const ID_CARD_BUCKET = "courier-id-cards";
export const PHOTO_BUCKET = "courier-photos";
const IMAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_BYTES = 5 * 1024 * 1024;

// --- Settings ---------------------------------------------------------------

export async function getDeliverySettings(supabase: SupabaseClient): Promise<DeliverySettings> {
  const { data } = await supabase.rpc("delivery_settings");
  type Row = { delivery_enabled: boolean; delivery_base_fee_minor: number; delivery_per_km_minor: number; delivery_max_km: number };
  const r = (data as Row[] | null)?.[0];
  if (!r) return DEFAULT_DELIVERY_SETTINGS;
  return { enabled: !!r.delivery_enabled, baseFeeMinor: Number(r.delivery_base_fee_minor), perKmMinor: Number(r.delivery_per_km_minor), maxKm: Number(r.delivery_max_km) };
}

export type DeliverySettingsErrors = Partial<Record<"baseFee" | "perKm" | "maxKm" | "reason", string>>;

export function readDeliverySettingsForm(form: FormData) {
  const enabled = form.get("enabled") === "on";
  const baseFee = parseBirr(String(form.get("baseFee") ?? ""), DELIVERY_LIMITS.baseFeeMinor);
  const perKm = parseBirr(String(form.get("perKm") ?? ""), DELIVERY_LIMITS.perKmMinor);
  const maxKmText = String(form.get("maxKm") ?? "").trim();
  const maxKm = /^\d{1,3}$/.test(maxKmText) && Number(maxKmText) >= 1 && Number(maxKmText) <= DELIVERY_LIMITS.maxKm ? Number(maxKmText) : null;
  const reason = String(form.get("reason") ?? "").trim().slice(0, 1000);
  const errors: DeliverySettingsErrors = {};
  if (baseFee === null) errors.baseFee = `0 – ${DELIVERY_LIMITS.baseFeeMinor / 100} birr.`;
  if (perKm === null) errors.perKm = `0 – ${DELIVERY_LIMITS.perKmMinor / 100} birr.`;
  if (maxKm === null) errors.maxKm = `1 – ${DELIVERY_LIMITS.maxKm} km.`;
  if (reason.length < 5) errors.reason = "Write why you are changing this (at least 5 characters).";
  return { errors, values: { enabled, baseFeeMinor: baseFee ?? 0, perKmMinor: perKm ?? 0, maxKm: maxKm ?? 1, reason } };
}

// --- Couriers ---------------------------------------------------------------

export type CourierRow = {
  user_id: string;
  full_name: string;
  phone: string;
  city: string;
  vehicle: string;
  id_number: string | null;
  id_last4: string | null;
  id_card_path: string | null;
  photo_path: string;
  payout_method: string;
  payout_provider_name: string | null;
  payout_account_name: string;
  payout_account_number: string;
  status: "pending" | "approved" | "rejected" | "suspended";
  review_note: string | null;
  reviewed_at: string | null;
  rating_sum: number;
  rating_count: number;
  deliveries_done: number;
  created_at: string;
};
export const COURIER_COLUMNS =
  "user_id, full_name, phone, city, vehicle, id_number, id_last4, id_card_path, photo_path, payout_method, payout_provider_name, payout_account_name, payout_account_number, status, review_note, reviewed_at, rating_sum, rating_count, deliveries_done, created_at";

export async function getMyCourier(supabase: SupabaseClient, userId: string) {
  const { data } = await supabase.from("couriers").select(COURIER_COLUMNS).eq("user_id", userId).maybeSingle();
  return (data as CourierRow | null) ?? null;
}

export type CourierFormErrors = Partial<Record<"fullName" | "phone" | "city" | "vehicle" | "idNumber" | "idCard" | "photo" | "payoutMethod" | "payoutProvider" | "payoutName" | "payoutNumber" | "form", string>>;

/** The application form (files are checked separately). */
export function readCourierForm(form: FormData) {
  const v = {
    fullName: String(form.get("fullName") ?? "").trim(),
    phone: normalizePhone(String(form.get("phone") ?? "")) ?? "",
    city: String(form.get("city") ?? "").trim(),
    vehicle: String(form.get("vehicle") ?? ""),
    idNumber: String(form.get("idNumber") ?? "").trim().toUpperCase(),
    payoutMethod: String(form.get("payoutMethod") ?? ""),
    payoutProvider: String(form.get("payoutProvider") ?? "").trim(),
    payoutName: String(form.get("payoutName") ?? "").trim(),
    payoutNumber: String(form.get("payoutNumber") ?? "").trim().replace(/\s+/g, " "),
  };
  const errors: CourierFormErrors = {};
  if (v.fullName.length < 3 || v.fullName.length > 80) errors.fullName = "Enter your full name as on your ID card.";
  if (!v.phone) errors.phone = "Enter a phone number buyers and sellers can call, e.g. 0911234567.";
  if (v.city.length < 2 || v.city.length > 80) errors.city = "Enter the city where you deliver.";
  if (!(VEHICLES as readonly string[]).includes(v.vehicle)) errors.vehicle = "Choose how you deliver.";
  if (!/^[A-Z0-9-]{4,30}$/.test(v.idNumber)) errors.idNumber = "Enter the ID number (letters and numbers, 4–30).";
  if (!isPaymentMethod(v.payoutMethod)) errors.payoutMethod = "Choose telebirr, a bank or a wallet.";
  if (v.payoutMethod === "other" && (v.payoutProvider.length < 2 || v.payoutProvider.length > 60)) errors.payoutProvider = "Enter the bank or wallet name.";
  if (v.payoutName.length < 2 || v.payoutName.length > 80) errors.payoutName = "Enter the name on the account.";
  if (!ACCOUNT_NUMBER_PATTERN.test(v.payoutNumber)) errors.payoutNumber = "Enter the phone or account number.";
  return { values: v, errors };
}

/** Checks one image file (JPG, PNG or WebP, max 5 MB). Returns an error text or null. */
export function imageProblem(file: unknown, label: string) {
  if (!(file instanceof File) || file.size === 0) return `Add ${label}.`;
  if (!IMAGE_TYPES[file.type]) return `${label[0].toUpperCase()}${label.slice(1)} must be a JPG, PNG or WebP photo.`;
  if (file.size > MAX_BYTES) return `${label[0].toUpperCase()}${label.slice(1)} is larger than 5 MB.`;
  return null;
}

/** Uploads into the courier's own folder. Returns the path, or null on failure. */
export async function uploadCourierImage(supabase: SupabaseClient, bucket: string, userId: string, file: File) {
  const path = `${userId}/${crypto.randomUUID()}.${IMAGE_TYPES[file.type]}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false });
  return error ? null : path;
}

export async function removeCourierImage(supabase: SupabaseClient, bucket: string, path: string | null | undefined) {
  if (path) await supabase.storage.from(bucket).remove([path]);
}

/** Short-lived link (5 minutes). Storage rules decide who may open it. */
export async function signedImage(supabase: SupabaseClient, bucket: string, path: string | null | undefined) {
  if (!path) return null;
  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, 300);
  return data?.signedUrl ?? null;
}

export function courierErrorText(message: string) {
  if (message.includes("ALREADY_REVIEWED")) return "Your courier account was already reviewed. Contact support to change your ID details.";
  if (message.includes("ACCOUNT_SUSPENDED")) return "Your account is suspended. Please contact support.";
  if (message.includes("INVALID_FILES")) return "The photos couldn't be saved. Please try again.";
  if (message.includes("INVALID_APPLICATION")) return "Check the details and try again.";
  if (message.includes("NOT_A_COURIER")) return "Only approved couriers can do this.";
  if (message.includes("JOB_TAKEN")) return "Another courier already took this job.";
  if (message.includes("TOO_MANY_JOBS")) return "You already have 3 active deliveries. Finish one first.";
  if (message.includes("OWN_ORDER")) return "You can't deliver your own order.";
  if (message.includes("TOO_LATE")) return "The package was already handed over — you can't give this job back. Contact support if there's a problem.";
  if (message.includes("NOT_NOW")) return "This step isn't possible right now. Refresh the page.";
  return "Something went wrong. Please try again.";
}

// --- Deliveries ---------------------------------------------------------------

export type DeliveryRow = {
  id: string;
  order_id: string;
  seller_order_id: string;
  store_id: string;
  status: DeliveryStatus;
  courier_id: string | null;
  pickup_lat: number;
  pickup_lng: number;
  drop_lat: number;
  drop_lng: number;
  distance_km: number;
  fee_minor: number;
  seller_handed_at: string | null;
  courier_picked_at: string | null;
  fee_received_at: string | null;
  last_lat: number | null;
  last_lng: number | null;
  last_location_at: string | null;
  created_at: string;
  fee_method: "cash" | "transfer" | "online" | null;
  tip_minor: number;
  fee_paid_online_at: string | null;
  payout_status: "none" | "owed" | "paid";
};
export const DELIVERY_COLUMNS =
  "id, order_id, seller_order_id, store_id, status, courier_id, pickup_lat, pickup_lng, drop_lat, drop_lng, distance_km, fee_minor, seller_handed_at, courier_picked_at, fee_received_at, last_lat, last_lng, last_location_at, created_at, fee_method, tip_minor, fee_paid_online_at, payout_status";

export function normalizeDelivery(r: DeliveryRow): DeliveryRow {
  return { ...r, distance_km: Number(r.distance_km), fee_minor: Number(r.fee_minor), tip_minor: Number(r.tip_minor ?? 0), payout_status: r.payout_status ?? "none" };
}

export type CourierCard = {
  courier_id: string;
  full_name: string;
  phone: string;
  city: string;
  vehicle: string;
  id_last4: string;
  photo_path: string;
  photo_url: string | null;
  rating_sum: number;
  rating_count: number;
  deliveries_done: number;
  payout_method: string;
  payout_provider_name: string | null;
  payout_account_name: string;
  payout_account_number: string;
};

/** The courier's card for the buyer, the seller or staff (database checks who may see it). */
export async function getCourierCard(supabase: SupabaseClient, deliveryId: string): Promise<CourierCard | null> {
  const { data } = await supabase.rpc("delivery_courier_card", { target_delivery: deliveryId });
  const row = (data as Omit<CourierCard, "photo_url">[] | null)?.[0];
  if (!row) return null;
  return { ...row, photo_url: await signedImage(supabase, PHOTO_BUCKET, row.photo_path) };
}

export type MyCourierRating = { delivery_id: string; stars: number; comment: string | null; tip_minor: number };

export async function getMyCourierRatings(supabase: SupabaseClient, userId: string, deliveryIds: string[]) {
  if (deliveryIds.length === 0) return [] as MyCourierRating[];
  const { data } = await supabase
    .from("courier_ratings")
    .select("delivery_id, stars, comment, tip_minor")
    .eq("rater_id", userId)
    .in("delivery_id", deliveryIds);
  return ((data as MyCourierRating[] | null) ?? []).map((r) => ({ ...r, tip_minor: Number(r.tip_minor) }));
}

/** Rating form: stars 1–5, optional comment and tip (birr). */
export function readRatingForm(form: FormData) {
  const stars = Number(form.get("stars"));
  const comment = String(form.get("comment") ?? "").trim().slice(0, 500);
  const tip = parseBirr(String(form.get("tip") ?? "").trim() || "0", 1000000);
  return { ok: Number.isInteger(stars) && stars >= 1 && stars <= 5 && tip !== null, stars, comment, tipMinor: tip ?? 0 };
}

// --- Order pages (buyer and seller) -----------------------------------------

/** Deliveries of one order (buyer) or one seller part (seller), with courier cards and my ratings. */
export async function loadDeliveriesFor(supabase: SupabaseClient, userId: string, by: { orderId: string } | { sellerOrderId: string }) {
  let query = supabase.from("deliveries").select(DELIVERY_COLUMNS);
  query = "orderId" in by ? query.eq("order_id", by.orderId) : query.eq("seller_order_id", by.sellerOrderId);
  const { data } = await query;
  const deliveries = ((data as DeliveryRow[] | null) ?? []).map(normalizeDelivery);
  const withCourier = deliveries.filter((d) => d.courier_id && !["waiting_payment", "open", "cancelled"].includes(d.status));
  const cards = Object.fromEntries(await Promise.all(withCourier.map(async (d) => [d.id, await getCourierCard(supabase, d.id)] as const)));
  const ratings = await getMyCourierRatings(supabase, userId, deliveries.filter((d) => d.status === "delivered" || d.status === "completed").map((d) => d.id));
  return { deliveries, cards: cards as Record<string, CourierCard | null>, ratings };
}

/** Buttons in the courier box. Returns a phrase key, or null if the form isn't about deliveries. */
export async function handleDeliveryAction(supabase: SupabaseClient, form: FormData) {
  const intent = form.get("intent");
  const id = String(form.get("deliveryId") ?? "");
  if (!["hand-over", "delivery-received", "rate-courier", "fee-method"].includes(String(intent))) return null;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, key: "delivery.msg_failed" as const };
  if (intent === "rate-courier") {
    const r = readRatingForm(form);
    if (!r.ok) return { ok: false, key: "delivery.msg_rate_failed" as const };
    const { error } = await supabase.rpc("rate_courier", { target_delivery: id, stars: r.stars, comment: r.comment || null, tip_minor: r.tipMinor });
    return error ? { ok: false, key: "delivery.msg_rate_failed" as const } : { ok: true, key: "delivery.msg_rated" as const };
  }
  const method = String(form.get("payMethod") ?? "cash");
  if (intent === "fee-method") {
    if (!["cash", "transfer", "online"].includes(method)) return { ok: false, key: "delivery.msg_failed" as const };
    const { error } = await supabase.rpc("buyer_change_fee_method", { target_delivery: id, pay_method: method });
    return error ? { ok: false, key: "delivery.msg_failed" as const } : { ok: true, key: "delivery.msg_method_changed" as const };
  }
  if (intent === "delivery-received") {
    if (!["cash", "transfer", "online"].includes(method)) return { ok: false, key: "delivery.msg_failed" as const };
    const tip = parseBirr(String(form.get("tip") ?? "").trim() || "0", 1000000);
    if (tip === null) return { ok: false, key: "delivery.msg_bad_tip" as const };
    const { error } = await supabase.rpc("buyer_confirm_delivery", { target_delivery: id, pay_method: method, tip });
    if (error) return { ok: false, key: error.message.includes("ONLINE_OFF") ? ("delivery.msg_online_off" as const) : ("delivery.msg_failed" as const) };
    // Online: go straight to the payment page
    if (method === "online") return { ok: true, key: "delivery.msg_received" as const, redirect: `/pay/delivery/${id}` };
    return { ok: true, key: "delivery.msg_received" as const };
  }
  const { error } = await supabase.rpc("seller_hand_over", { target_delivery: id });
  if (error) return { ok: false, key: "delivery.msg_failed" as const };
  return { ok: true, key: intent === "hand-over" ? ("delivery.msg_handed" as const) : ("delivery.msg_received" as const) };
}
