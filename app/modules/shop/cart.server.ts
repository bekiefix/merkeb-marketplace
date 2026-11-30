// Cart (server-only). Row-level security guarantees users only touch their own cart.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CurrencyCode } from "../../lib/money";
import { publicImageUrl } from "../catalog/images.server";
import { listingHref } from "../catalog/listings.server";

type CartRow = {
  id: string;
  quantity: number;
  listing_id: string;
  listings: {
    id: string;
    slug: string;
    title: string;
    department: "physical" | "digital" | "service";
    price_minor: number;
    currency: CurrencyCode;
    stock_quantity: number | null;
    stores: { id: string; name: string; slug: string; verification_status: string; status: string } | null;
    listing_images: { thumb_path: string }[] | null;
  } | null; // null = listing no longer visible (paused, removed, store suspended)
};

export type CartLine = {
  id: string;
  listingId: string;
  title: string;
  href: string;
  department: "physical" | "digital" | "service";
  imageUrl: string | null;
  unitPriceMinor: number;
  currency: CurrencyCode;
  quantity: number;
  maxQuantity: number;
  lineTotalMinor: number;
  problem: string | null; // translation key, e.g. "cart.problem_only" (with stock)
  stock: number;
};

export type CartGroup = {
  store: { id: string; name: string; slug: string; verified: boolean };
  lines: CartLine[];
  subtotalMinor: number;
  currency: CurrencyCode;
};

export async function getCart(supabase: SupabaseClient, userId: string) {
  const { data } = await supabase
    .from("cart_items")
    .select(
      "id, quantity, listing_id, listings(id, slug, title, department, price_minor, currency, stock_quantity, stores(id, name, slug, verification_status, status), listing_images(thumb_path, position))",
    )
    .eq("user_id", userId)
    .order("created_at")
    .order("position", { referencedTable: "listings.listing_images" })
    .limit(1, { referencedTable: "listings.listing_images" });

  const rows = (data as unknown as CartRow[] | null) ?? [];
  const groups = new Map<string, CartGroup>();
  const unavailable: { id: string }[] = [];

  for (const row of rows) {
    const l = row.listings;
    if (!l || !l.stores || l.stores.status !== "active") {
      unavailable.push({ id: row.id });
      continue;
    }
    const stock = l.department === "physical" ? (l.stock_quantity ?? 0) : 1;
    const maxQuantity = l.department === "physical" ? Math.max(0, Math.min(99, stock)) : 1;
    const problem =
      l.department === "physical" && stock === 0
        ? "cart.problem_out"
        : l.department === "physical" && row.quantity > stock
          ? "cart.problem_only"
          : null;

    const line: CartLine = {
      id: row.id,
      listingId: l.id,
      title: l.title,
      href: listingHref(l.stores.slug, l.slug),
      department: l.department,
      imageUrl: l.listing_images?.[0] ? publicImageUrl(l.listing_images[0].thumb_path) : null,
      unitPriceMinor: l.price_minor,
      currency: l.currency,
      quantity: row.quantity,
      maxQuantity,
      lineTotalMinor: l.price_minor * row.quantity, // integers only
      problem,
      stock,
    };

    const group =
      groups.get(l.stores.id) ??
      {
        store: { id: l.stores.id, name: l.stores.name, slug: l.stores.slug, verified: l.stores.verification_status === "verified" },
        lines: [],
        subtotalMinor: 0,
        currency: l.currency,
      };
    group.lines.push(line);
    group.subtotalMinor += line.lineTotalMinor;
    groups.set(l.stores.id, group);
  }

  const list = [...groups.values()];
  const totalMinor = list.reduce((sum, g) => sum + g.subtotalMinor, 0);
  const itemCount = list.reduce((n, g) => n + g.lines.reduce((m, l) => m + l.quantity, 0), 0);
  const hasProblems = list.some((g) => g.lines.some((l) => l.problem)) || unavailable.length > 0;
  return { groups: list, unavailable, totalMinor, currency: (list[0]?.currency ?? "ETB") as CurrencyCode, itemCount, hasProblems };
}

export async function getCartCount(supabase: SupabaseClient, userId: string) {
  const { count } = await supabase.from("cart_items").select("id", { count: "exact", head: true }).eq("user_id", userId);
  return count ?? 0;
}

/** Adds to the cart, or increases the quantity if it's already there. */
export async function addToCart(supabase: SupabaseClient, userId: string, listingId: string, quantity: number) {
  const qty = Math.max(1, Math.min(99, Math.trunc(quantity) || 1));
  const { data: existing } = await supabase
    .from("cart_items")
    .select("id, quantity")
    .eq("user_id", userId)
    .eq("listing_id", listingId)
    .maybeSingle();

  const { error } = existing
    ? await supabase.from("cart_items").update({ quantity: Math.min(99, existing.quantity + qty) }).eq("id", existing.id)
    : await supabase.from("cart_items").insert({ user_id: userId, listing_id: listingId, quantity: qty });

  if (!error) return { ok: true as const };
  if (/own listing/i.test(error.message)) return { ok: false as const, message: "shop.own_listing" };
  if (/not available/i.test(error.message)) return { ok: false as const, message: "shop.unavailable" };
  if (/ACCOUNT_SUSPENDED/.test(error.message)) return { ok: false as const, message: "checkout.err_suspended" };
  return { ok: false as const, message: "shop.add_failed" };
}

export async function updateCartQuantity(supabase: SupabaseClient, itemId: string, quantity: number) {
  const qty = Math.trunc(quantity);
  if (qty < 1 || qty > 99) return false;
  const { error } = await supabase.from("cart_items").update({ quantity: qty }).eq("id", itemId);
  return !error;
}

export async function removeCartItem(supabase: SupabaseClient, itemId: string) {
  const { error } = await supabase.from("cart_items").delete().eq("id", itemId);
  return !error;
}
