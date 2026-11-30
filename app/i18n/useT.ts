// React hooks: const t = useT(); t("header.search")
import { useRouteLoaderData } from "react-router";
import { DEFAULT_LOCALE, isLocale, type Locale } from "./locales";
import { isMessageKey, translate, translateCategory, type MessageKey, type Vars } from "./translate";

export function useLocale(): Locale {
  const data = useRouteLoaderData("root") as { locale?: string } | undefined;
  return isLocale(data?.locale) ? data.locale : DEFAULT_LOCALE;
}

export function useT() {
  const locale = useLocale();
  return (key: MessageKey, vars?: Vars) => translate(locale, key, vars);
}

export function useCategoryName() {
  const locale = useLocale();
  return (slugOrName: string) => translateCategory(locale, slugOrName);
}

/** "5 min ago", "3 h ago", "2 d ago" in the visitor's language. */
export function useTimeAgo() {
  const t = useT();
  return (iso: string) => {
    const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (minutes < 1) return t("time.just_now");
    if (minutes < 60) return t("time.min_ago", { n: minutes });
    if (minutes < 60 * 24) return t("time.h_ago", { n: Math.round(minutes / 60) });
    return t("time.d_ago", { n: Math.round(minutes / (60 * 24)) });
  };
}

/** For values that may be a message key OR already-written text (e.g. form errors). */
export function useTx() {
  const locale = useLocale();
  return (keyOrText: string | undefined) =>
    keyOrText === undefined ? undefined : isMessageKey(keyOrText) ? translate(locale, keyOrText) : keyOrText;
}
