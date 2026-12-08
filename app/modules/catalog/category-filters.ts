// Filters on category pages (read from the address, e.g. /c/phones?min=1000&deals=1).

export type CategoryFilters = { min: string; max: string; deals: boolean; verified: boolean; city: string };

const money = (v: string | null) => (v && /^\d{1,9}(\.\d{1,2})?$/.test(v.trim()) ? v.trim() : "");

export function readCategoryFilters(url: URL): CategoryFilters {
  const p = url.searchParams;
  const city = (p.get("city") ?? "").trim();
  return {
    min: money(p.get("min")),
    max: money(p.get("max")),
    deals: p.get("deals") === "1",
    verified: p.get("verified") === "1",
    city: city.length <= 60 && /^[\p{L}\p{M} .'-]*$/u.test(city) ? city : "",
  };
}

/** ETB → santim (minor units) for the database. */
export function toMinor(v: string): number | undefined {
  return v ? Math.round(Number(v) * 100) : undefined;
}

export function activeFilterCount(f: CategoryFilters) {
  return [f.min, f.max, f.deals, f.verified, f.city].filter(Boolean).length;
}

/** The filters as address parameters (to keep them when sorting). */
export function filterParams(f: CategoryFilters): Record<string, string> {
  return { min: f.min, max: f.max, deals: f.deals ? "1" : "", verified: f.verified ? "1" : "", city: f.city };
}
