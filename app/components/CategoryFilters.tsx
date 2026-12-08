import { useState } from "react";
import { Form } from "react-router";
import type { CategoryFilters as Filters } from "../modules/catalog/category-filters";
import { activeFilterCount } from "../modules/catalog/category-filters";
import { useCategoryName, useT } from "../i18n/useT";

const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100";

type Props = {
  slug: string;
  family: { slug: string; name: string }[]; // subcategories (or the parent's, on a subcategory page)
  currentSlug: string;
  filters: Filters;
  cities: string[];
  sort: string;
};

// Left column on category pages (a fold-out panel on phones).
export function CategoryFilters({ slug, family, currentSlug, filters, cities, sort }: Props) {
  const t = useT();
  const catName = useCategoryName();
  const [open, setOpen] = useState(false);
  const count = activeFilterCount(filters);

  return (
    <aside aria-label={t("filters.title")}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex w-full items-center justify-between rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-ink lg:hidden">
        <span>⚙️ {t("filters.title")}{count > 0 ? ` (${count})` : ""}</span>
        <span aria-hidden="true">{open ? "▲" : "▼"}</span>
      </button>

      <div className={`${open ? "block" : "hidden"} mt-3 space-y-6 rounded-xl bg-white p-5 shadow-sm lg:mt-0 lg:block`}>
        {family.length > 0 && (
          <nav aria-label={t("filters.subcategories")}>
            <p className="text-sm font-bold text-ink">{t("filters.subcategories")}</p>
            <ul className="mt-2 space-y-1 text-sm">
              {family.map((c) => (
                <li key={c.slug}>
                  <a href={`/c/${c.slug}`} aria-current={c.slug === currentSlug ? "page" : undefined}
                    className={`block rounded px-2 py-1 ${c.slug === currentSlug ? "bg-brand-50 font-semibold text-brand-800" : "text-ink hover:bg-slate-100"}`}>
                    {catName(c.name)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}

        <Form method="get" action={`/c/${slug}`} className="space-y-5">
          <input type="hidden" name="sort" value={sort} />
          <fieldset>
            <legend className="text-sm font-bold text-ink">{t("filters.price")}</legend>
            <div className="mt-1 flex items-center gap-2">
              <label className="sr-only" htmlFor="cf-min">{t("filters.min_label")}</label>
              <input id="cf-min" name="min" inputMode="decimal" defaultValue={filters.min} placeholder={t("filters.min")} className={field} />
              <span aria-hidden="true">–</span>
              <label className="sr-only" htmlFor="cf-max">{t("filters.max_label")}</label>
              <input id="cf-max" name="max" inputMode="decimal" defaultValue={filters.max} placeholder={t("filters.max")} className={field} />
            </div>
          </fieldset>

          <div className="space-y-2 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="deals" value="1" defaultChecked={filters.deals} className="h-4 w-4 accent-brand-700" />
              {t("filters.deals_only")}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="verified" value="1" defaultChecked={filters.verified} className="h-4 w-4 accent-brand-700" />
              {t("filters.verified_only")}
            </label>
          </div>

          {cities.length > 0 && (
            <div>
              <label htmlFor="cf-city" className="text-sm font-bold text-ink">{t("filters.city")}</label>
              <select id="cf-city" name="city" defaultValue={filters.city} className={field}>
                <option value="">{t("filters.anywhere")}</option>
                {cities.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          )}

          <div className="flex items-center gap-3">
            <button className="flex-1 rounded-full bg-gold-400 py-2 text-sm font-semibold text-ink hover:bg-gold-300">{t("filters.show_results")}</button>
            {count > 0 && <a href={`/c/${slug}`} className="text-sm font-semibold text-brand-700 hover:underline">{t("filters.clear")}</a>}
          </div>
        </Form>
      </div>
    </aside>
  );
}
