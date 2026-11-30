import { useState } from "react";
import { Form } from "react-router";
import { CONDITIONS } from "../modules/catalog/listing-form";
import type { FilterCategory, SearchFilters as Filters } from "../modules/catalog/search.server";
import { useCategoryName, useT } from "../i18n/useT";

const field =
  "mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100";
const DEPTS = ["physical", "digital", "service"] as const;

type Props = { filters: Filters; categories: FilterCategory[]; cities: string[]; activeCount: number };

// Filter panel. On phones it folds away behind a "Filters" button.
export function SearchFilters({ filters, categories, cities, activeCount }: Props) {
  const [open, setOpen] = useState(false);
  const t = useT();
  const catName = useCategoryName();
  const showCondition = filters.d === "" || filters.d === "physical";

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between rounded-xl border border-brand-200 bg-white px-4 py-2.5 text-sm font-semibold text-ink md:hidden"
      >
        <span>⚙️ {t("filters.title")}{activeCount > 0 ? ` (${activeCount})` : ""}</span>
        <span aria-hidden="true">{open ? "▲" : "▼"}</span>
      </button>

      <Form
        method="get"
        action="/search"
        className={`${open ? "block" : "hidden"} mt-3 space-y-5 rounded-2xl border border-brand-100 bg-white p-5 md:mt-0 md:block`}
      >
        <input type="hidden" name="q" value={filters.q} />
        <input type="hidden" name="sort" value={filters.sort} />

        <fieldset>
          <legend className="text-sm font-semibold text-ink">{t("filters.department")}</legend>
          <div className="mt-2 space-y-1.5 text-sm">
            {(["", ...DEPTS] as const).map((d) => (
              <label key={d || "all"} className="flex items-center gap-2">
                <input type="radio" name="d" value={d} defaultChecked={filters.d === d} className="accent-brand-700" />
                {d ? t(`dept.${d}`) : t("filters.all_departments")}
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor="f-c" className="text-sm font-semibold text-ink">
            {t("filters.category")}
          </label>
          <select id="f-c" name="c" defaultValue={filters.c} className={field}>
            <option value="">{t("filters.all_categories")}</option>
            {DEPTS.map((d) => (
              <optgroup key={d} label={t(`dept.${d}`)}>
                {categories
                  .filter((c) => c.department === d)
                  .map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.parentSlug ? `↳ ${catName(c.name)}` : catName(c.name)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </div>

        <fieldset>
          <legend className="text-sm font-semibold text-ink">{t("filters.price")}</legend>
          <div className="mt-1 flex items-center gap-2">
            <input name="min" inputMode="decimal" placeholder={t("filters.min")} defaultValue={filters.min} aria-label={t("filters.min_label")} className={field} />
            <span className="mt-1 text-slate-400">–</span>
            <input name="max" inputMode="decimal" placeholder={t("filters.max")} defaultValue={filters.max} aria-label={t("filters.max_label")} className={field} />
          </div>
        </fieldset>

        {showCondition && (
          <div>
            <label htmlFor="f-cond" className="text-sm font-semibold text-ink">
              {t("filters.condition")}
            </label>
            <select id="f-cond" name="cond" defaultValue={filters.cond} className={field}>
              <option value="">{t("filters.any_condition")}</option>
              {CONDITIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {t(`cond.${c.value}`)}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label htmlFor="f-city" className="text-sm font-semibold text-ink">
            {t("filters.city")}
          </label>
          <select id="f-city" name="city" defaultValue={filters.city} className={field}>
            <option value="">{t("filters.anywhere")}</option>
            {cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="flex gap-2 pt-1">
          <button type="submit" className="flex-1 rounded-full bg-brand-700 py-2.5 text-sm font-semibold text-white hover:bg-brand-600">
            {t("filters.apply")}
          </button>
          <a
            href={filters.q ? `/search?q=${encodeURIComponent(filters.q)}` : "/search"}
            className="rounded-full px-4 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50"
          >
            {t("filters.clear")}
          </a>
        </div>
      </Form>
    </div>
  );
}
