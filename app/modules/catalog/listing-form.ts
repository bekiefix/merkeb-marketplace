// Listing form rules (checked on the server).
import { slugify } from "./store-form";

export type Department = "physical" | "digital" | "service";
export const DEPARTMENTS: Department[] = ["physical", "digital", "service"];

export const DEPARTMENT_INFO: Record<Department, { label: string; icon: string; help: string }> = {
  physical: { label: "Physical product", icon: "📦", help: "Items you deliver: phones, clothes, coffee, crafts…" },
  digital: { label: "Digital product", icon: "💾", help: "Files buyers download: e-books, courses, templates…" },
  service: { label: "Service", icon: "🛠️", help: "Work you do for buyers: design, tutoring, repairs…" },
};

export const CONDITIONS = [
  { value: "new", label: "New" },
  { value: "used", label: "Used" },
  { value: "refurbished", label: "Refurbished" },
] as const;

const MAX_PRICE_MINOR = 10_000_000_000; // ETB 100,000,000

/**
 * "1,899.50" → 189950 (santim). Pure text parsing — no decimal math.
 * Returns undefined if the text is not a valid amount.
 */
export function parseMoneyToMinor(input: string): number | undefined {
  const text = input.replace(/[\s,]/g, "");
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return undefined;
  const whole = Number(match[1]);
  const cents = Number((match[2] ?? "").padEnd(2, "0"));
  const minor = whole * 100 + cents;
  return minor <= MAX_PRICE_MINOR ? minor : undefined;
}

/** 189950 → "1899.50" (for putting back into an input box). */
export function minorToInput(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return "";
  const whole = Math.trunc(minor / 100);
  const cents = String(minor % 100).padStart(2, "0");
  return `${whole}.${cents}`;
}

/** Unique-enough web address for a listing: "iphone-13-128gb-k3f9". */
export function makeListingSlug(title: string): string {
  const base = slugify(title).slice(0, 140).replace(/-+$/g, "") || "item";
  const suffix = Math.random().toString(36).slice(2, 6).padEnd(4, "0");
  return `${base}-${suffix}`;
}

export type ListingFormErrors = Partial<
  Record<
    | "title"
    | "category"
    | "description"
    | "price"
    | "compareAt"
    | "stock"
    | "condition"
    | "deliveryDays"
    | "deliveryNote"
    | "specifications"
    | "city"
    | "form",
    string
  >
>;

/** One product detail, e.g. { name: "Storage", value: "128 GB" }. */
export type Specification = { name: string; value: string };
export const MAX_SPECIFICATIONS = 20;

/**
 * "Storage: 128 GB" on each line → [{ name: "Storage", value: "128 GB" }].
 * Empty lines are skipped. Same limits as the database (migration 0047).
 */
export function parseSpecifications(text: string): { specs: Specification[]; error?: string } {
  const specs: Specification[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf(":");
    const name = at > 0 ? line.slice(0, at).trim() : "";
    const value = at > 0 ? line.slice(at + 1).trim() : "";
    if (!name || !value) return { specs, error: "Write each detail as “Name: value”, one per line." };
    if (name.length > 40 || value.length > 120) return { specs, error: "Keep names under 40 and values under 120 characters." };
    specs.push({ name, value });
  }
  if (specs.length > MAX_SPECIFICATIONS) return { specs, error: `Add at most ${MAX_SPECIFICATIONS} details.` };
  return { specs };
}

/** The opposite of parseSpecifications (for putting back into a text box). */
export function specificationsToText(specs: Specification[] | null | undefined): string {
  return (specs ?? []).map((s) => `${s.name}: ${s.value}`).join("\n");
}

export function readListingForm(form: FormData, department: Department) {
  const title = String(form.get("title") ?? "").trim();
  const categoryId = Number(form.get("categoryId"));
  const description = String(form.get("description") ?? "").trim();
  const priceText = String(form.get("price") ?? "");
  const compareText = String(form.get("compareAt") ?? "").trim();
  const deliveryNote = String(form.get("deliveryNote") ?? "").trim();

  const errors: ListingFormErrors = {};
  if (title.length < 3 || title.length > 140) errors.title = "Enter a title between 3 and 140 characters.";
  if (!Number.isInteger(categoryId) || categoryId <= 0) errors.category = "Choose a category.";
  if (description.length > 5000) errors.description = "Keep the description under 5,000 characters.";

  const price = parseMoneyToMinor(priceText);
  if (price === undefined) errors.price = "Enter a price like 1899 or 1899.50.";

  let compareAt: number | null = null;
  if (compareText) {
    const parsed = parseMoneyToMinor(compareText);
    if (parsed === undefined) errors.compareAt = "Enter an amount like 2499 or leave it empty.";
    else if (price !== undefined && parsed <= price) errors.compareAt = "The original price must be higher than the price.";
    else compareAt = parsed;
  }
  if (deliveryNote.length > 120) errors.deliveryNote = "Keep this under 120 characters.";

  // Specifications and an own city: physical products and services only
  let specifications: Specification[] = [];
  let city: string | null = null;
  if (department !== "digital") {
    const parsed = parseSpecifications(String(form.get("specifications") ?? ""));
    if (parsed.error) errors.specifications = parsed.error;
    specifications = parsed.specs;
    city = String(form.get("city") ?? "").trim().replace(/\s+/g, " ") || null;
    if (city && (city.length < 2 || city.length > 80)) errors.city = "Enter a city between 2 and 80 characters, or leave it empty.";
  }

  let stock: number | null = null;
  let condition: string | null = null;
  let deliveryDays: number | null = null;

  if (department === "physical") {
    stock = Number(form.get("stock"));
    if (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000) errors.stock = "Enter how many you have (0 or more).";
    condition = String(form.get("condition") ?? "");
    if (!CONDITIONS.some((c) => c.value === condition)) errors.condition = "Choose the condition.";
  }
  if (department === "service") {
    deliveryDays = Number(form.get("deliveryDays"));
    if (!Number.isInteger(deliveryDays) || deliveryDays < 1 || deliveryDays > 365) {
      errors.deliveryDays = "Enter a number of days between 1 and 365.";
    }
  }

  return {
    errors,
    values: {
      title,
      category_id: categoryId,
      description: description || null,
      price_minor: price ?? 0,
      compare_at_price_minor: compareAt,
      currency: "ETB" as const,
      stock_quantity: stock,
      condition: condition as "new" | "used" | "refurbished" | null,
      delivery_days: deliveryDays,
      delivery_note: deliveryNote || (department === "digital" ? "Instant download" : null),
      specifications,
      city,
    },
  };
}

/** The status chosen by the button the seller clicked. */
export function readStatusIntent(form: FormData): "draft" | "active" | "paused" | null {
  const intent = form.get("intent");
  if (intent === "publish") return "active";
  if (intent === "draft") return "draft";
  if (intent === "pause") return "paused";
  return null;
}
