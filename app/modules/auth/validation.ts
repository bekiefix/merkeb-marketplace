// Input checks for sign-up and sign-in. These run on the SERVER,
// so they cannot be bypassed by editing the page in the browser.

export const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "am", label: "አማርኛ (Amharic)" },
  { code: "om", label: "Afaan Oromoo" },
  { code: "ar", label: "العربية (Arabic)" },
  { code: "fr", label: "Français (French)" },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]["code"];

export type FieldErrors = Partial<Record<"displayName" | "email" | "password" | "language" | "adult" | "form", string>>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validatePassword(password: string): string | undefined {
  if (password.length < 10) return "Use at least 10 characters.";
  if (password.length > 72) return "Use 72 characters or fewer.";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return "Include uppercase letters, lowercase letters and a number.";
  }
  return undefined;
}

export function readSignUpForm(form: FormData) {
  const displayName = String(form.get("displayName") ?? "").trim();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const language = String(form.get("language") ?? "en");
  const adult = form.get("adult") === "yes";

  const errors: FieldErrors = {};
  if (displayName.length < 2 || displayName.length > 80) errors.displayName = "Enter a name between 2 and 80 characters.";
  if (!EMAIL_PATTERN.test(email)) errors.email = "Enter a valid email address.";
  const passwordError = validatePassword(password);
  if (passwordError) errors.password = passwordError;
  if (!LANGUAGES.some((l) => l.code === language)) errors.language = "Choose a language.";
  if (!adult) errors.adult = "You must be 18 or older to use Merkeb.";

  return { values: { displayName, email, password, language: language as LanguageCode, adult }, errors };
}

export function readSignInForm(form: FormData) {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const errors: FieldErrors = {};
  if (!EMAIL_PATTERN.test(email)) errors.email = "Enter a valid email address.";
  if (!password) errors.password = "Enter your password.";
  return { values: { email, password }, errors };
}

/** Only allow redirects to pages on Merkeb itself (blocks "open redirect" attacks). */
export function safeRedirectPath(value: FormDataEntryValue | string | null, fallback = "/account") {
  const path = typeof value === "string" ? value : "";
  return path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/\\") ? path : fallback;
}
