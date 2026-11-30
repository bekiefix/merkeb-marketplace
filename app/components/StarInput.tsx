import { useState } from "react";

// 1–5 star picker. Works with keyboard and screen readers (it's a radio group).
export function StarInput({ name = "stars", defaultValue = 0 }: { name?: string; defaultValue?: number }) {
  const [value, setValue] = useState(defaultValue);
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  const labels = ["", "Poor", "Fair", "Good", "Very good", "Excellent"];

  return (
    <fieldset>
      <legend className="sr-only">Your rating</legend>
      <div className="flex items-center gap-1" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="cursor-pointer" onMouseEnter={() => setHover(n)}>
            <input
              type="radio"
              name={name}
              value={n}
              defaultChecked={defaultValue === n}
              onChange={() => setValue(n)}
              className="peer sr-only"
              required
            />
            <span
              aria-hidden="true"
              className={`block text-3xl leading-none transition peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-brand-500 ${
                n <= shown ? "text-gold-400" : "text-slate-300"
              }`}
            >
              ★
            </span>
            <span className="sr-only">{n} star{n === 1 ? "" : "s"}</span>
          </label>
        ))}
        <span className="ml-2 text-sm text-slate-600">{labels[shown]}</span>
      </div>
    </fieldset>
  );
}
