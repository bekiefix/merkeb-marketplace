import { Form } from "react-router";
import { SORT_OPTIONS, type SortOption } from "../modules/catalog/browse";
import { useT } from "../i18n/useT";

const SORT_KEYS = { newest: "sort.newest", "price-asc": "sort.price_asc", "price-desc": "sort.price_desc" } as const;

// "Sort by" dropdown. Changes the ?sort= part of the address.
export function SortSelect({ value, keep = {} }: { value: SortOption; keep?: Record<string, string> }) {
  const t = useT();
  return (
    <Form method="get" className="flex items-center gap-2 text-sm">
      {/* Keep the chosen filters when the sort order changes */}
      {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <label htmlFor="sort" className="text-slate-600">
        {t("browse.sort_by")}
      </label>
      <select
        id="sort"
        name="sort"
        defaultValue={value}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="rounded-full border border-brand-200 bg-white px-3 py-1.5"
      >
        {SORT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {t(SORT_KEYS[o.value])}
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="rounded-full border px-3 py-1">{t("browse.apply")}</button>
      </noscript>
    </Form>
  );
}
