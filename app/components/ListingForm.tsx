import { useState } from "react";
import { Form } from "react-router";
import { SeoHelper } from "./SeoHelper";
import { FormField } from "./FormField";
import {
  CONDITIONS,
  DEPARTMENT_INFO,
  minorToInput,
  specificationsToText,
  type Department,
  type Specification,
  type ListingFormErrors,
} from "../modules/catalog/listing-form";
import type { CategoryOption } from "../modules/catalog/seller-listings.server";

type Defaults = {
  title?: string;
  category_id?: number;
  description?: string | null;
  price_minor?: number;
  compare_at_price_minor?: number | null;
  stock_quantity?: number | null;
  condition?: string | null;
  delivery_days?: number | null;
  delivery_note?: string | null;
  specifications?: Specification[] | null;
  city?: string | null;
  status?: string;
};

type ListingFormProps = {
  department: Department;
  categories: CategoryOption[];
  defaults?: Defaults;
  errors?: ListingFormErrors;
  busy?: boolean;
  editing?: boolean;
  seo?: { storeSlug?: string; listingSlug?: string; photos?: number };
};

const selectClass =
  "mt-1 w-full rounded-xl border bg-white px-4 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100";

function MoneyInput({ name, label, defaultValue, error, hint }: { name: string; label: string; defaultValue?: string; error?: string; hint?: string }) {
  return (
    <div>
      <label htmlFor={name} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <div
        className={`mt-1 flex items-center overflow-hidden rounded-xl border bg-white text-sm focus-within:ring-2 ${
          error ? "border-red-400 focus-within:ring-red-100" : "border-brand-200 focus-within:ring-brand-100"
        }`}
      >
        <span className="bg-cream px-3 py-2.5 font-semibold text-slate-600">ETB</span>
        <input
          id={name}
          name={name}
          inputMode="decimal"
          defaultValue={defaultValue}
          placeholder="0.00"
          aria-invalid={error ? true : undefined}
          className="w-full px-3 py-2.5 focus:outline-none"
        />
      </div>
      <p className={`mt-1 text-xs ${error ? "text-red-700" : "text-slate-500"}`}>{error ?? hint}</p>
    </div>
  );
}

export function ListingForm({ department, categories, defaults = {}, errors = {}, busy, editing, seo }: ListingFormProps) {
  const info = DEPARTMENT_INFO[department];
  // What the seller has typed so far (for the SEO helper)
  const [live, setLive] = useState({
    title: defaults.title ?? "",
    description: defaults.description ?? "",
    categoryId: defaults.category_id ? String(defaults.category_id) : "",
    price: minorToInput(defaults.price_minor) ?? "",
  });

  return (
    <Form
      method="post"
      className="space-y-6"
      noValidate
      onChange={(e) => {
        const f = new FormData(e.currentTarget);
        setLive({ title: String(f.get("title") ?? ""), description: String(f.get("description") ?? ""), categoryId: String(f.get("categoryId") ?? ""), price: String(f.get("price") ?? "") });
      }}
    >
      <p className="inline-flex items-center gap-2 rounded-full bg-cream px-4 py-1.5 text-sm font-semibold text-brand-800">
        <span aria-hidden="true">{info.icon}</span> {info.label}
      </p>

      {errors.form && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {errors.form}
        </p>
      )}

      <FormField
        label="Title"
        name="title"
        maxLength={140}
        defaultValue={defaults.title}
        error={errors.title}
        hint={
          department === "service"
            ? "Say what you do, e.g. “Professional logo design for your business”."
            : "Be specific, e.g. “Samsung Galaxy A15, 128 GB, black”."
        }
      />

      <div>
        <label htmlFor="categoryId" className="block text-sm font-medium text-ink">
          Category
        </label>
        <select
          id="categoryId"
          name="categoryId"
          defaultValue={defaults.category_id ?? ""}
          className={`${selectClass} ${errors.category ? "border-red-400" : "border-brand-200"}`}
        >
          <option value="" disabled>
            Choose a category…
          </option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.parentId ? `   ↳ ${c.name}` : c.name}
            </option>
          ))}
        </select>
        {errors.category && <p className="mt-1 text-xs text-red-700">{errors.category}</p>}
      </div>

      <div>
        <label htmlFor="description" className="block text-sm font-medium text-ink">
          Description
        </label>
        <textarea
          id="description"
          name="description"
          rows={6}
          maxLength={5000}
          defaultValue={defaults.description ?? ""}
          className={`${selectClass} border-brand-200`}
          placeholder={
            department === "service"
              ? "What's included, what you need from the buyer, how many revisions…"
              : "Features, size, what's in the box, warranty…"
          }
        />
        {errors.description && <p className="mt-1 text-xs text-red-700">{errors.description}</p>}
      </div>

      <SeoHelper
        title={live.title}
        description={live.description}
        categoryId={live.categoryId}
        photos={seo?.photos}
        storeSlug={seo?.storeSlug}
        listingSlug={seo?.listingSlug}
        priceText={live.price ? `ETB ${live.price}` : undefined}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <MoneyInput
          name="price"
          label={department === "service" ? "Starting price" : "Price"}
          defaultValue={minorToInput(defaults.price_minor)}
          error={errors.price}
          hint="What the buyer pays."
        />
        <MoneyInput
          name="compareAt"
          label="Original price (optional)"
          defaultValue={minorToInput(defaults.compare_at_price_minor)}
          error={errors.compareAt}
          hint="Only if it's on sale. Must be higher than the price."
        />
      </div>

      {department === "physical" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Quantity in stock"
            name="stock"
            type="number"
            min={0}
            inputMode="numeric"
            defaultValue={defaults.stock_quantity ?? 1}
            error={errors.stock}
          />
          <div>
            <label htmlFor="condition" className="block text-sm font-medium text-ink">
              Condition
            </label>
            <select
              id="condition"
              name="condition"
              defaultValue={defaults.condition ?? "new"}
              className={`${selectClass} ${errors.condition ? "border-red-400" : "border-brand-200"}`}
            >
              {CONDITIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            {errors.condition && <p className="mt-1 text-xs text-red-700">{errors.condition}</p>}
          </div>
        </div>
      )}

      {department === "service" && (
        <FormField
          label="Delivery time (days)"
          name="deliveryDays"
          type="number"
          min={1}
          max={365}
          inputMode="numeric"
          defaultValue={defaults.delivery_days ?? 3}
          error={errors.deliveryDays}
          hint="How many days you need to finish the work."
        />
      )}

      <FormField
        label={department === "digital" ? "Delivery note" : "Delivery note (optional)"}
        name="deliveryNote"
        maxLength={120}
        defaultValue={defaults.delivery_note ?? (department === "digital" ? "Instant download" : "")}
        error={errors.deliveryNote}
        hint={
          department === "physical"
            ? "Shown on the card, e.g. “Addis Ababa: 1–2 days · Nationwide: 3–5 days”."
            : department === "digital"
              ? "File upload arrives in a later step."
              : "e.g. “Online or in person in Adama”."
        }
      />

      {department !== "digital" && (
        <>
          <FormField
            label="Location (optional)"
            name="city"
            maxLength={80}
            defaultValue={defaults.city ?? ""}
            error={errors.city}
            hint="City where the item or service is. Leave empty to use your store's city."
          />
          <div>
            <label htmlFor="specifications" className="block text-sm font-medium text-ink">
              Specifications (optional)
            </label>
            <textarea
              id="specifications"
              name="specifications"
              rows={4}
              defaultValue={specificationsToText(defaults.specifications)}
              placeholder={department === "physical" ? "Storage: 128 GB\nColour: Black" : "Language: Amharic, English\nRevisions: 2"}
              aria-invalid={errors.specifications ? true : undefined}
              className={`mt-1 w-full rounded-xl border bg-white px-4 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 ${errors.specifications ? "border-red-400" : "border-brand-200"}`}
            />
            {errors.specifications ? (
              <p className="mt-1 text-xs text-red-700">{errors.specifications}</p>
            ) : (
              <p className="mt-1 text-xs text-slate-500">One detail per line, like “Storage: 128 GB”. Up to 20.</p>
            )}
          </div>
        </>
      )}

      <div className="flex flex-wrap gap-3 border-t border-brand-100 pt-6">
        <button
          type="submit"
          name="intent"
          value="publish"
          disabled={busy}
          className="rounded-full bg-brand-700 px-8 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
        >
          {busy ? "Saving…" : editing && defaults.status === "active" ? "Save and keep live" : "Publish"}
        </button>
        <button
          type="submit"
          name="intent"
          value="draft"
          disabled={busy}
          className="rounded-full border border-brand-700 px-6 py-3 font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-60"
        >
          Save as draft
        </button>
        {editing && defaults.status === "active" && (
          <button
            type="submit"
            name="intent"
            value="pause"
            disabled={busy}
            className="rounded-full px-6 py-3 font-semibold text-slate-600 hover:bg-cream disabled:opacity-60"
          >
            Save and pause
          </button>
        )}
      </div>
    </Form>
  );
}
