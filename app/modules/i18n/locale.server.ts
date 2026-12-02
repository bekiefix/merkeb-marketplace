// Which language to show (server-only).
// Order: 1) the language the person picked (cookie)  2) the browser's
// languages (Accept-Language)  3) English.
import { DEFAULT_LOCALE, isLocale, LOCALES, type Locale } from "../../i18n/locales";
import { translate, type MessageKey, type Vars } from "../../i18n/translate";

export const LANG_COOKIE = "marzeneb_lang";
const ONE_YEAR = 60 * 60 * 24 * 365;

function fromCookie(request: Request): Locale | null {
  const cookie = request.headers.get("Cookie") ?? "";
  const m = cookie.match(/(?:^|;\s*)marzeneb_lang=([a-z]{2})(?:;|$)/);
  return m && isLocale(m[1]) ? m[1] : null;
}

function fromAcceptLanguage(request: Request): Locale | null {
  const header = request.headers.get("Accept-Language") ?? "";
  const wanted = header
    .split(",")
    .map((part) => {
      const [tag, q] = part.trim().split(";q=");
      return { lang: tag.toLowerCase().split("-")[0], q: q ? Number(q) : 1 };
    })
    .filter((x) => x.lang && !Number.isNaN(x.q))
    .sort((a, b) => b.q - a.q);
  for (const w of wanted) if ((LOCALES as readonly string[]).includes(w.lang)) return w.lang as Locale;
  return null;
}

export function getLocale(request: Request): Locale {
  return fromCookie(request) ?? fromAcceptLanguage(request) ?? DEFAULT_LOCALE;
}

export function localeCookieHeader(locale: Locale, request: Request) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${LANG_COOKIE}=${locale}; Max-Age=${ONE_YEAR}; Path=/; SameSite=Lax${secure}`;
}

/** Translate on the server (page titles, emails later). */
export function serverT(request: Request) {
  const locale = getLocale(request);
  return (key: MessageKey, vars?: Vars) => translate(locale, key, vars);
}
