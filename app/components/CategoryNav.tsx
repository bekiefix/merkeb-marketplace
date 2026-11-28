import type { Category } from "../modules/catalog/types";

// Horizontal category bar under the header. Scrolls sideways on phones.
export function CategoryNav({ categories }: { categories: Category[] }) {
  return (
    <nav aria-label="Categories" className="border-b border-brand-100 bg-white">
      <ul className="mx-auto flex max-w-6xl gap-2 overflow-x-auto px-4 py-2.5 [scrollbar-width:none]">
        <li>
          <a
            href="#"
            className="block whitespace-nowrap rounded-full bg-brand-700 px-4 py-1.5 text-sm font-medium text-white"
          >
            All categories
          </a>
        </li>
        {categories.map((category) => (
          <li key={category.slug}>
            <a
              href="#"
              className="block whitespace-nowrap rounded-full px-4 py-1.5 text-sm text-ink hover:bg-brand-50 hover:text-brand-700"
            >
              {category.name}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
