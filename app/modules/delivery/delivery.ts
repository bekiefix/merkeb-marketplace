// Courier delivery — shared by the server and the pages.

export type DeliveryStatus = "waiting_payment" | "open" | "accepted" | "picked_up" | "arrived" | "delivered" | "completed" | "cancelled";
export const DELIVERY_STATUSES: DeliveryStatus[] = ["waiting_payment", "open", "accepted", "picked_up", "arrived", "delivered", "completed", "cancelled"];
/** The courier is on the job (location is shared, maps refresh). */
export const ACTIVE_STATUSES: DeliveryStatus[] = ["accepted", "picked_up", "arrived"];

export const VEHICLES = ["foot", "bicycle", "motorbike", "car", "other"] as const;
export type Vehicle = (typeof VEHICLES)[number];
export const VEHICLE_EMOJI: Record<Vehicle, string> = { foot: "🚶", bicycle: "🚲", motorbike: "🛵", car: "🚗", other: "🚚" };

export type DeliverySettings = { enabled: boolean; baseFeeMinor: number; perKmMinor: number; maxKm: number };
export const DEFAULT_DELIVERY_SETTINGS: DeliverySettings = { enabled: false, baseFeeMinor: 5000, perKmMinor: 1500, maxKm: 30 };
export const DELIVERY_LIMITS = { baseFeeMinor: 100000, perKmMinor: 50000, maxKm: 500 } as const;

/** Same as the database: base + per km for every started km (at least 1). */
export function deliveryFeeMinor(km: number, s: DeliverySettings) {
  return s.baseFeeMinor + s.perKmMinor * Math.max(1, Math.ceil(km - 0.0001));
}

/** Inside Ethiopia (same box as the database). */
export function isValidPoint(lat: number, lng: number) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 3 && lat <= 15.5 && lng >= 32.5 && lng <= 48.5;
}

/** Reads `${name}Lat` / `${name}Lng` from a form. */
export function readPoint(form: FormData, name: string) {
  const lat = Number(form.get(`${name}Lat`));
  const lng = Number(form.get(`${name}Lng`));
  return String(form.get(`${name}Lat`) ?? "") !== "" && isValidPoint(lat, lng) ? { lat, lng } : null;
}

/** "4.5" average with one decimal, or null when there are no ratings. */
export function averageRating(sum: number, count: number) {
  return count > 0 ? (Math.round((sum * 10) / count) / 10).toFixed(1) : null;
}

/** What the courier sees for each step. */
export const COURIER_STATUS_LABEL: Record<DeliveryStatus, string> = {
  waiting_payment: "Waiting for the buyer's payment",
  open: "Open — waiting for a courier",
  accepted: "Go to the seller and pick up",
  picked_up: "Picked up — on the way to the buyer",
  arrived: "Arrived at the buyer",
  delivered: "Delivered — confirm the delivery fee",
  completed: "Completed ✓",
  cancelled: "Cancelled",
};
