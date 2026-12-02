import { useState } from "react";
import { Form } from "react-router";
import { FormField } from "./FormField";
import { ETHIOPIAN_CITIES, slugify, type StoreFormErrors } from "../modules/catalog/store-form";

type StoreFormProps = {
  mode: "create" | "edit";
  defaults?: { name?: string; slug?: string; tagline?: string | null; city?: string | null; description?: string | null };
  errors?: StoreFormErrors;
  busy?: boolean;
};

export function StoreForm({ mode, defaults = {}, errors = {}, busy }: StoreFormProps) {
  const [name, setName] = useState(defaults.name ?? "");
  const [slug, setSlug] = useState(defaults.slug ?? "");
  const [slugEdited, setSlugEdited] = useState(Boolean(defaults.slug));

  return (
    <Form method="post" className="space-y-5" noValidate>
      {errors.form && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {errors.form}
        </p>
      )}

      <FormField
        label="Store name"
        name="name"
        required
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          if (!slugEdited && mode === "create") setSlug(slugify(e.target.value));
        }}
        error={errors.name}
        hint="You can use Amharic or any language."
      />

      {mode === "create" ? (
        <div>
          <label htmlFor="slug" className="block text-sm font-medium text-ink">
            Store web address
          </label>
          <div
            className={`mt-1 flex items-center overflow-hidden rounded-xl border bg-white text-sm focus-within:ring-2 ${
              errors.slug ? "border-red-400 focus-within:ring-red-100" : "border-brand-200 focus-within:ring-brand-100"
            }`}
          >
            <span className="bg-cream px-3 py-2.5 text-slate-500">marzeneb…/store/</span>
            <input
              id="slug"
              name="slug"
              required
              value={slug}
              onChange={(e) => {
                setSlugEdited(true);
                setSlug(e.target.value.toLowerCase());
              }}
              aria-invalid={errors.slug ? true : undefined}
              className="w-full px-3 py-2.5 focus:outline-none"
              placeholder="abebe-phones"
            />
          </div>
          <p className={`mt-1 text-xs ${errors.slug ? "text-red-700" : "text-slate-500"}`}>
            {errors.slug ?? "English letters, numbers and dashes. This can't be changed later."}
          </p>
        </div>
      ) : (
        <p className="text-sm text-slate-600">
          Web address: <span className="font-semibold text-ink">/store/{defaults.slug}</span>
        </p>
      )}

      <FormField
        label="Tagline (optional)"
        name="tagline"
        maxLength={140}
        defaultValue={defaults.tagline ?? ""}
        error={errors.tagline}
        hint="One short line, e.g. “Original phones and accessories with warranty”."
      />

      <div>
        <label htmlFor="city" className="block text-sm font-medium text-ink">
          City
        </label>
        <input
          id="city"
          name="city"
          list="ethiopian-cities"
          defaultValue={defaults.city ?? ""}
          className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-4 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
        />
        <datalist id="ethiopian-cities">
          {ETHIOPIAN_CITIES.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        {errors.city && <p className="mt-1 text-xs text-red-700">{errors.city}</p>}
      </div>

      <div>
        <label htmlFor="description" className="block text-sm font-medium text-ink">
          About your store (optional)
        </label>
        <textarea
          id="description"
          name="description"
          rows={4}
          maxLength={2000}
          defaultValue={defaults.description ?? ""}
          className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-4 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
        />
        {errors.description && <p className="mt-1 text-xs text-red-700">{errors.description}</p>}
      </div>

      <button
        type="submit"
        disabled={busy}
        className="rounded-full bg-brand-700 px-8 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
      >
        {busy ? "Saving…" : mode === "create" ? "Open my store" : "Save changes"}
      </button>
    </Form>
  );
}
