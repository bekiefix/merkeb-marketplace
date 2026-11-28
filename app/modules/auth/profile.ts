// Validation for editing your own profile (runs on the server).
import { LANGUAGES, type FieldErrors } from "./validation";

export type ProfileErrors = FieldErrors & { phone?: string };

/**
 * Turns common Ethiopian phone formats into international (E.164) format.
 *   0911234567    → +251911234567
 *   251911234567  → +251911234567
 *   +251911234567 → +251911234567
 * Returns null for empty input, or undefined if invalid.
 */
export function normalizePhone(raw: string): string | null | undefined {
  const cleaned = raw.replace(/[\s\-()]/g, "");
  if (cleaned === "") return null;
  let phone = cleaned;
  if (/^0[79]\d{8}$/.test(phone)) phone = `+251${phone.slice(1)}`;
  else if (/^251[79]\d{8}$/.test(phone)) phone = `+${phone}`;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : undefined;
}

export function readProfileForm(form: FormData) {
  const displayName = String(form.get("displayName") ?? "").trim();
  const language = String(form.get("language") ?? "");
  const phone = normalizePhone(String(form.get("phone") ?? ""));

  const errors: ProfileErrors = {};
  if (displayName.length < 2 || displayName.length > 80) errors.displayName = "Enter a name between 2 and 80 characters.";
  if (!LANGUAGES.some((l) => l.code === language)) errors.language = "Choose a language.";
  if (phone === undefined) errors.phone = "Enter a valid phone number, e.g. 0911234567 or +251911234567.";

  return { values: { display_name: displayName, preferred_language: language, phone: phone ?? null }, errors };
}

export function readMode(form: FormData): "buyer" | "seller" | null {
  const mode = form.get("mode");
  return mode === "buyer" || mode === "seller" ? mode : null;
}
