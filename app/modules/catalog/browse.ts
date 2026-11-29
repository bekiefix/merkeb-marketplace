// Browse settings that are safe to use in the browser and the server.

export type Department = "physical" | "digital" | "service";
export type SortOption = "newest" | "price-asc" | "price-desc";

export const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "newest", label: "Newest" },
  { value: "price-asc", label: "Price: low to high" },
  { value: "price-desc", label: "Price: high to low" },
];

export function readSort(url: URL): SortOption {
  const s = url.searchParams.get("sort");
  return s === "price-asc" || s === "price-desc" ? s : "newest";
}

export const DEPARTMENT_PAGES: Record<Department, { title: string; intro: string }> = {
  physical: { title: "Physical products", intro: "Electronics, fashion, home goods and more, delivered by sellers across Ethiopia." },
  digital: { title: "Digital products", intro: "E-books, courses, templates, music and software with instant delivery." },
  service: { title: "Services", intro: "Hire skilled professionals for design, writing, tutoring, repairs and more." },
};
