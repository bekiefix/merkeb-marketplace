// Input checks for sign-up and sign-in. Error values are translation keys
// (see app/i18n/messages); pages show them with t(). These run on the SERVER,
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
  if (password.length < 10) return "err.password_short";
  if (password.length > 72) return "err.password_long";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return "err.password_mix";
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
  if (displayName.length < 2 || displayName.length > 80) errors.displayName = "err.name_length";
  if (!EMAIL_PATTERN.test(email)) errors.email = "err.email_invalid";
  const passwordError = validatePassword(password);
  if (passwordError) errors.password = passwordError;
  if (!LANGUAGES.some((l) => l.code === language)) errors.language = "err.language";
  if (!adult) errors.adult = "err.adult";

  return { values: { displayName, email, password, language: language as LanguageCode, adult }, errors };
}

export function readSignInForm(form: FormData) {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const errors: FieldErrors = {};
  if (!EMAIL_PATTERN.test(email)) errors.email = "err.email_invalid";
  if (!password) errors.password = "err.password_required";
  return { values: { email, password }, errors };
}

/** Only allow redirects to pages on Marzeneb itself (blocks "open redirect" attacks). */
export function safeRedirectPath(value: FormDataEntryValue | string | null, fallback = "/account") {
  const path = typeof value === "string" ? value : "";
  // Browsers silently remove tabs/new lines, so "/\t/evil.com" would become "//evil.com".
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return fallback;
  return path.startsWith("/") && !path.startsWith("//") ? path : fallback;
}
