// translate(locale, key, { name: "Abebe" }) → text in that language.
// Missing translations fall back to English, so nothing is ever blank.
import { am } from "./messages/am";
import { ar } from "./messages/ar";
import { en, type MessageKey, type Messages } from "./messages/en";
import { fr } from "./messages/fr";
import { om } from "./messages/om";
import type { Locale } from "./locales";

const DICTIONARIES: Record<Locale, Partial<Messages>> = { en, am, om, ar, fr };

export type Vars = Record<string, string | number>;

export function translate(locale: Locale, key: MessageKey, vars?: Vars): string {
  const text = DICTIONARIES[locale]?.[key] ?? en[key] ?? key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => (name in vars ? String(vars[name]) : `{${name}}`));
}

/** Is this string one of our message keys? (for keys built at runtime) */
export function isMessageKey(key: string): key is MessageKey {
  return key in en;
}

// English category names (from the database) → their slug, so cards can be translated.
const CATEGORY_SLUG_BY_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(en)
    .filter(([k]) => k.startsWith("cat."))
    .map(([k, v]) => [v, k.slice(4)]),
);

export function translateCategory(locale: Locale, slugOrName: string): string {
  const slug = isMessageKey(`cat.${slugOrName}`) ? slugOrName : CATEGORY_SLUG_BY_NAME[slugOrName];
  const key = `cat.${slug}`;
  return slug && isMessageKey(key) ? translate(locale, key) : slugOrName;
}

export type { MessageKey, Locale };
