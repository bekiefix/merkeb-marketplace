// Store form rules (checked on the server).

export const ETHIOPIAN_CITIES = [
  "Addis Ababa", "Adama", "Bahir Dar", "Dire Dawa", "Gondar", "Hawassa", "Jimma",
  "Mekelle", "Dessie", "Bishoftu", "Shashemene", "Arba Minch", "Harar", "Jijiga",
  "Debre Birhan", "Nekemte", "Hosaena", "Asosa", "Gambela", "Semera",
];

// Web addresses we keep for Marzeneb itself.
const RESERVED = new Set([
  "admin", "api", "account", "login", "logout", "signup", "seller", "sellers", "store", "stores",
  "new", "edit", "marzeneb", "help", "support", "search", "settings", "official",
]);

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** "Abebe's Phone Shop!" → "abebes-phone-shop". Non-Latin letters are removed. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
}

export type StoreFormErrors = Partial<Record<"name" | "slug" | "tagline" | "city" | "description" | "form", string>>;

export function readStoreForm(form: FormData, { creating }: { creating: boolean }) {
  const name = String(form.get("name") ?? "").trim();
  const slug = String(form.get("slug") ?? "").trim().toLowerCase();
  const tagline = String(form.get("tagline") ?? "").trim();
  const city = String(form.get("city") ?? "").trim();
  const description = String(form.get("description") ?? "").trim();

  const errors: StoreFormErrors = {};
  if (name.length < 2 || name.length > 80) errors.name = "Enter a store name between 2 and 80 characters.";
  if (creating) {
    if (slug.length < 3 || slug.length > 60 || !SLUG_PATTERN.test(slug)) {
      errors.slug = "Use 3–60 lowercase English letters, numbers and single dashes, e.g. abebe-phones.";
    } else if (RESERVED.has(slug)) {
      errors.slug = "That web address is reserved. Please choose another.";
    }
  }
  if (tagline.length > 140) errors.tagline = "Keep the tagline under 140 characters.";
  if (city.length > 80) errors.city = "City name is too long.";
  if (description.length > 2000) errors.description = "Keep the description under 2,000 characters.";

  return {
    values: { name, slug, tagline: tagline || null, city: city || null, description: description || null },
    errors,
  };
}

/** Turns database errors into friendly messages. */
export function storeErrorMessage(message: string): StoreFormErrors {
  if (message.includes("stores_slug_key")) return { slug: "That web address is already taken. Try another." };
  if (message.includes("stores_owner_id_key")) return { form: "You already have a store." };
  return { form: "We couldn't save your store. Please try again." };
}
