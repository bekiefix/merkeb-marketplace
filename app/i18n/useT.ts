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

/** For values that may be a message key OR already-written text (e.g. form errors). */
export function useTx() {
  const locale = useLocale();
  return (keyOrText: string | undefined) =>
    keyOrText === undefined ? undefined : isMessageKey(keyOrText) ? translate(locale, keyOrText) : keyOrText;
}
