import { Form, useLocation } from "react-router";
import { LOCALES, LOCALE_NAMES } from "../i18n/locales";
import { useLocale, useT } from "../i18n/useT";

// Language menu in the header. Changing it saves the choice and reloads the page.
export function LanguageSwitcher({ id = "site-language" }: { id?: string } = {}) {
  const t = useT();
  const locale = useLocale();
  const location = useLocation();
  return (
    <Form method="post" action="/set-language" className="flex items-center gap-1">
      <input type="hidden" name="redirectTo" value={location.pathname + location.search} />
      <label htmlFor={id} className="sr-only">
        {t("header.language")}
      </label>
      <select
        id={id}
        name="lang"
        defaultValue={locale}
        key={locale}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="rounded-full border border-brand-200 bg-white px-3 py-1.5"
      >
        {LOCALES.map((code) => (
          <option key={code} value={code} lang={code}>
            {LOCALE_NAMES[code]}
          </option>
        ))}
      </select>
      <noscript>
        <button className="rounded-full border border-brand-200 px-2 py-1 text-xs">{t("header.language_apply")}</button>
      </noscript>
    </Form>
  );
}
