import { Form } from "react-router";
import { SORT_OPTIONS, type SortOption } from "../modules/catalog/browse";

// "Sort by" dropdown. Changes the ?sort= part of the address.
export function SortSelect({ value }: { value: SortOption }) {
  return (
    <Form method="get" className="flex items-center gap-2 text-sm">
      <label htmlFor="sort" className="text-slate-600">
        Sort by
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
            {o.label}
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="rounded-full border px-3 py-1">Apply</button>
      </noscript>
    </Form>
  );
}
