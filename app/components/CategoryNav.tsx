import type { CategoryLink } from "../modules/catalog/types";
import { useCategoryName, useT } from "../i18n/useT";

// Horizontal category bar under the header. Scrolls sideways on phones.
export function CategoryNav({ categories, activeSlug }: { categories: CategoryLink[]; activeSlug?: string }) {
  const t = useT();
  const catName = useCategoryName();
  const pill = "block whitespace-nowrap rounded-full px-4 py-1.5 text-sm";
  return (
    <nav aria-label={t("nav.categories")} className="border-b border-brand-100 bg-white">
      <ul className="mx-auto flex max-w-6xl gap-2 overflow-x-auto px-4 py-2.5 [scrollbar-width:none]">
        <li>
          <a
            href="/"
            className={`${pill} ${!activeSlug ? "bg-brand-700 font-medium text-white" : "text-ink hover:bg-brand-50"}`}
          >
            {t("nav.all")}
          </a>
        </li>
        {categories.map((category) => (
          <li key={category.slug}>
            <a
              href={`/c/${category.slug}`}
              aria-current={category.slug === activeSlug ? "page" : undefined}
              className={`${pill} ${
                category.slug === activeSlug
                  ? "bg-brand-700 font-medium text-white"
                  : "text-ink hover:bg-brand-50 hover:text-brand-700"
              }`}
            >
              {catName(category.name)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
