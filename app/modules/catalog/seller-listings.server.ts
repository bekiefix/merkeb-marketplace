// Seller-side listing queries (server-only).
import { redirect } from "react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getMyStore } from "./stores.server";
import type { Department, Specification } from "./listing-form";

export type CategoryOption = { id: number; name: string; parentId: number | null };

/** Categories for one department, parents followed by their subcategories. */
export async function getCategoryOptions(supabase: SupabaseClient, department: Department) {
  const { data } = await supabase
    .from("categories")
    .select("id, name, parent_id, sort_order")
    .eq("department", department)
    .order("sort_order");
  const rows = (data ?? []) as { id: number; name: string; parent_id: number | null }[];
  const parents = rows.filter((r) => r.parent_id === null);
  const ordered: CategoryOption[] = [];
  for (const parent of parents) {
    ordered.push({ id: parent.id, name: parent.name, parentId: null });
    for (const child of rows.filter((r) => r.parent_id === parent.id)) {
      ordered.push({ id: child.id, name: child.name, parentId: parent.id });
    }
  }
  return ordered;
}

/** The seller's store, or send them to open one first. */
export async function requireMyStore(supabase: SupabaseClient, userId: string, headers: Headers) {
  const store = await getMyStore(supabase, userId);
  if (!store) throw redirect("/seller", { headers });
  return store;
}

export const SELLER_LISTING_COLUMNS =
  "id, slug, title, department, category_id, description, price_minor, compare_at_price_minor, currency, status, stock_quantity, condition, delivery_days, delivery_note, specifications, city, updated_at, review_status, submitted_at, pending_changes, review_note, categories(name)";

export type SellerListingRow = {
  id: string;
  slug: string;
  title: string;
  department: Department;
  category_id: number;
  description: string | null;
  price_minor: number;
  compare_at_price_minor: number | null;
  currency: "ETB" | "USD" | "EUR" | "GBP";
  status: "draft" | "active" | "paused" | "removed";
  stock_quantity: number | null;
  condition: "new" | "used" | "refurbished" | null;
  delivery_days: number | null;
  delivery_note: string | null;
  specifications: Specification[];
  city: string | null;
  updated_at: string;
  /** Digital products are reviewed by Marzeneb staff. */
  review_status: "approved" | "pending" | "rejected";
  submitted_at: string | null;
  pending_changes: Record<string, unknown> | null;
  review_note: string | null;
  categories: { name: string } | null;
};


export function listingErrorMessage(message: string) {
  if (/category/i.test(message)) return "That category doesn't fit this type of listing.";
  if (/row-level security|permission/i.test(message)) return "You can't change this listing.";
  return "We couldn't save the listing. Please check the fields and try again.";
}
