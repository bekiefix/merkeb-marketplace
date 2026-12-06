// Orders and checkout (server-only). All writes go through database functions.
import { couponErrorText } from "./coupon-form";
import { formatMoney } from "../../lib/money";
import type { MessageKey } from "../../i18n/translate";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizePhone } from "../auth/profile";

export type CheckoutErrors = Partial<Record<"name" | "phone" | "city" | "address" | "note" | "form", string>>;

export function readCheckoutForm(form: FormData, needsShipping: boolean) {
  const name = String(form.get("name") ?? "").trim();
  const phone = normalizePhone(String(form.get("phone") ?? ""));
  const city = String(form.get("city") ?? "").trim();
  const address = String(form.get("address") ?? "").trim();
  const note = String(form.get("note") ?? "").trim();

  const errors: CheckoutErrors = {};
  // Values are translation keys (shown with t() on the page)
  if (name.length < 2 || name.length > 80) errors.name = "checkout.err_name";
  if (!phone) errors.phone = "checkout.err_phone";
  if (needsShipping && !city) errors.city = "checkout.err_city";
  if (needsShipping && address.length < 3) errors.address = "checkout.err_address";
  if (city.length > 80) errors.city = "checkout.err_city_long";
  if (address.length > 200) errors.address = "checkout.err_address_long";
  if (note.length > 300) errors.note = "checkout.err_note";
  return { values: { name, phone: phone ?? "", city, address, note }, errors };
}

/** Turns database error codes into friendly messages. */
type Translator = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Database error code → text in the shopper's language. */
export function translateCheckoutError(message: string, t: Translator): string {
  const coupon = couponErrorText(message, t);
  if (coupon) return t("checkout.err_code_prefix", { text: coupon });
  if (message.includes("ACCOUNT_SUSPENDED")) return t("checkout.err_suspended");
  if (message.includes("VOUCHER_NOT_AVAILABLE")) return t("checkout.err_voucher_gone");
  if (message.includes("VOUCHER_NOT_IN_DIRECT_MODE")) return t("checkout.err_voucher_direct");
  if (message.includes("DELIVERY_NOT_AVAILABLE")) return t("checkout.err_delivery_off");
  if (message.includes("INVALID_DROP_LOCATION")) return t("checkout.err_drop");
  if (message.includes("STORE_NO_PICKUP")) return t("checkout.err_no_pickup", { store: message.split("STORE_NO_PICKUP:")[1]?.trim() ?? "" });
  if (message.includes("TOO_FAR")) return t("checkout.err_too_far", { store: message.split("TOO_FAR:")[1]?.trim() ?? "" });
  if (message.includes("SELLER_NO_PAYMENT_ACCOUNT")) {
    return t("checkout.err_no_account", { store: message.split("SELLER_NO_PAYMENT_ACCOUNT:")[1]?.trim() ?? "" });
  }
  if (message.includes("VOUCHER_MIN_ORDER")) {
    const min = Number(message.split("VOUCHER_MIN_ORDER:")[1]) || 0;
    return t("checkout.err_voucher_min", { amount: formatMoney({ amountMinor: min, currency: "ETB" }) });
  }
  const [code, ...rest] = message.split(":");
  const item = rest.join(":");
  switch (code) {
    case "CART_EMPTY": return t("checkout.err_cart_empty");
    case "OUT_OF_STOCK": return t("checkout.err_out_of_stock", { item });
    case "ITEM_UNAVAILABLE": return t("checkout.err_unavailable", { item });
    case "OWN_LISTING": return t("checkout.err_own", { item });
    case "ADDRESS_REQUIRED": return t("checkout.err_address_required");
    case "INVALID_PHONE": return t("checkout.err_phone_invalid");
    default: return t("checkout.err_failed");
  }
}

export function checkoutErrorMessage(message: string): string {
  const coupon = couponErrorText(message);
  if (coupon) return `Discount code: ${coupon}`;
  if (message.includes("ACCOUNT_SUSPENDED")) return "Your account is suspended, so you can't place orders. Please contact support.";
  if (message.includes("VOUCHER_NOT_AVAILABLE")) return "That reward can't be used any more. Please choose again.";
  if (message.includes("VOUCHER_MIN_ORDER")) {
    const min = Number(message.split("VOUCHER_MIN_ORDER:")[1]) || 0;
    return `This reward needs an order of at least ${(min / 100).toLocaleString("en")} birr.`;
  }
  const [code, detail] = message.split(":");
  switch (code) {
    case "CART_EMPTY":
      return "Your cart is empty.";
    case "OUT_OF_STOCK":
      return `Sorry, “${detail}” doesn't have enough stock left. Please update your cart.`;
    case "ITEM_UNAVAILABLE":
      return `“${detail}” is no longer available. Please remove it from your cart.`;
    case "OWN_LISTING":
      return `You can't buy your own listing (“${detail}”).`;
    case "ADDRESS_REQUIRED":
      return "Enter a delivery city and address for physical items.";
    case "INVALID_PHONE":
      return "Enter a valid phone number.";
    default:
      return "We couldn't place your order. Please try again.";
  }
}

export async function placeOrder(
  supabase: SupabaseClient,
  v: ReturnType<typeof readCheckoutForm>["values"],
  couponCode: string | null = null,
  voucherId: string | null = null,
  courier: { lat: number; lng: number } | null = null,
) {
  const { data, error } = await supabase.rpc("place_order", {
    contact_name: v.name,
    contact_phone: v.phone,
    ship_city: v.city || null,
    ship_address: v.address || null,
    buyer_note: v.note || null,
    coupon_code: couponCode,
    use_voucher: voucherId,
    want_courier: courier !== null,
    drop_lat: courier?.lat ?? null,
    drop_lng: courier?.lng ?? null,
  });
  if (error) return { ok: false as const, message: checkoutErrorMessage(error.message), code: error.message };
  // payment_id is null in "pay each other" mode (the buyer pays the sellers directly)
  const row = (data as { order_id: string; payment_id: string | null; order_number: string }[])[0];
  return { ok: true as const, ...row };
}

export type OrderItem = { id: string; listing_id: string | null; title: string; quantity: number; unit_price_minor: number; line_total_minor: number; department: string };
export type SellerOrder = {
  id: string;
  status: string;
  subtotal_minor: number;
  discount_minor: number;
  coupon_code: string | null;
  refunded_minor: number;
  tracking_note: string | null;
  seller_order_events: { status: string; actor: string; note: string | null; created_at: string }[];
  stores: { id: string; name: string; slug: string } | null;
  order_items: OrderItem[];
  direct_status: "awaiting" | "reported" | "confirmed" | "rejected" | null;
  direct_method: string | null;
  direct_reference: string | null;
  direct_seller_note: string | null;
  download_approved_at: string | null;
};
export type BuyerOrder = {
  id: string;
  order_number: string;
  status: "pending_payment" | "paid" | "cancelled";
  currency: "ETB";
  total_minor: number;
  discount_minor: number;
  voucher_discount_minor: number;
  refunded_minor: number;
  payment_mode: "platform" | "direct";
  service_fee_minor: number;
  contact_name: string;
  contact_phone: string;
  ship_city: string | null;
  ship_address: string | null;
  buyer_note: string | null;
  expires_at: string;
  paid_at: string | null;
  created_at: string;
  seller_orders: SellerOrder[];
  payments: { id: string; status: string; provider: string; created_at: string }[];
};

/** One order with its seller parts and payments. Row-level security: buyer only. */
export async function getBuyerOrder(supabase: SupabaseClient, orderId: string) {
  const { data } = await supabase
    .from("orders")
    .select(
      "id, order_number, status, currency, total_minor, discount_minor, voucher_discount_minor, refunded_minor, payment_mode, service_fee_minor, contact_name, contact_phone, ship_city, ship_address, buyer_note, expires_at, paid_at, created_at, seller_orders(id, status, subtotal_minor, discount_minor, coupon_code, refunded_minor, tracking_note, direct_status, direct_method, direct_reference, direct_seller_note, download_approved_at, stores(id, name, slug), order_items(id, listing_id, title, quantity, unit_price_minor, line_total_minor, department), seller_order_events(status, actor, note, created_at)), payments(id, status, provider, created_at)",
    )
    .eq("id", orderId)
    .order("created_at", { referencedTable: "payments", ascending: false })
    .order("created_at", { referencedTable: "seller_orders.seller_order_events", ascending: true })
    .maybeSingle();
  return (data as unknown as BuyerOrder | null) ?? null;
}

/** Buyer confirms they received one seller's part of the order. */
export async function confirmReceived(supabase: SupabaseClient, sellerOrderId: string) {
  const { error } = await supabase.rpc("buyer_confirm_received", { target_order: sellerOrderId });
  return !error;
}

export type MyReview = { id: string; order_item_id: string; rating: number; comment: string | null; seller_reply: string | null; status: string };

/** The buyer's own reviews for these order items. */
export async function getMyReviews(supabase: SupabaseClient, orderItemIds: string[]) {
  if (orderItemIds.length === 0) return [] as MyReview[];
  const { data } = await supabase
    .from("reviews")
    .select("id, order_item_id, rating, comment, seller_reply, status")
    .in("order_item_id", orderItemIds);
  return (data as MyReview[] | null) ?? [];
}

export function reviewErrorMessage(message: string) {
  // Returns a message key — the page translates it.
  if (message.includes("NOT_COMPLETED")) return "review.err_not_completed" as const;
  if (message.includes("INVALID_RATING")) return "review.err_rating" as const;
  if (message.includes("COMMENT_TOO_LONG")) return "review.err_too_long" as const;
  return "review.err_generic" as const;
}
