import { useMemo, useState } from "react";
import { Form } from "react-router";
import {
  cleanDesign, contrast, LOCALES5, ROW_SOURCES, shades,
  type Announcement, type FooterColumn, type HomeSection, type MenuLink, type SiteDesign, type Text5, type Theme,
} from "../modules/design/design";

// The Designer's editor (staff page, English only). Everything is edited in the
// browser, then saved at once — the old design goes to the history for undo.

const LANG_LABEL: Record<string, string> = { en: "English", am: "አማርኛ", om: "Oromoo", ar: "العربية", fr: "Français" };
const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100";
const small = "rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-ink hover:bg-slate-50 disabled:opacity-40";
const card = "rounded-2xl bg-white p-5 ring-1 ring-brand-100";

type Editable = Omit<SiteDesign, "logo_path">;

function move<T>(list: T[], i: number, by: number): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const copy = [...list];
  [copy[i], copy[j]] = [copy[j], copy[i]];
  return copy;
}

export function DesignEditor({ initial, categories }: { initial: Editable; categories: { slug: string; name: string }[] }) {
  const [d, setD] = useState<Editable>(initial);
  const { errors } = useMemo(() => cleanDesign(d), [d]);
  const changed = JSON.stringify(d) !== JSON.stringify(initial);
  const set = <K extends keyof Editable>(k: K, v: Editable[K]) => setD((x) => ({ ...x, [k]: v }));

  return (
    <Form method="post" className="mt-6 space-y-8">
      <input type="hidden" name="intent" value="save" />
      <input type="hidden" name="design" value={JSON.stringify(d)} />

      <section id="theme" className={card}>
        <h2 className="text-xl font-bold text-ink">🎨 Colours, font and corners</h2>
        <ThemeEditor theme={d.theme} onChange={(v) => set("theme", v)} />
      </section>

      <section id="announcement" className={card}>
        <h2 className="text-xl font-bold text-ink">📢 Announcement bar</h2>
        <p className="mt-1 text-sm text-slate-600">A thin gold bar above the header on every page — for sales, holidays or news.</p>
        <AnnouncementEditor value={d.announcement} onChange={(v) => set("announcement", v)} />
      </section>

      <section id="menu" className={card}>
        <h2 className="text-xl font-bold text-ink">☰ Header menu</h2>
        <p className="mt-1 text-sm text-slate-600">Links in the dark bar under the search box (up to 12). Links start with “/” (a Marzeneb page) or “https://”.</p>
        <LinkList links={d.menu} max={12} onChange={(v) => set("menu", v)} />
      </section>

      <section id="footer" className={card}>
        <h2 className="text-xl font-bold text-ink">⬇️ Footer</h2>
        <p className="mt-1 text-sm text-slate-600">Up to 5 columns, each with a title and up to 10 links.</p>
        <FooterEditor columns={d.footer} onChange={(v) => set("footer", v)} />
      </section>

      <section id="home" className={card}>
        <h2 className="text-xl font-bold text-ink">🏠 Home page sections</h2>
        <p className="mt-1 text-sm text-slate-600">The order of the slideshow and the product rows on the home page.</p>
        <HomeEditor sections={d.home} categories={categories} onChange={(v) => set("home", v)} />
      </section>

      <div className="sticky bottom-0 z-10 -mx-4 border-t border-brand-100 bg-cream/95 px-4 py-4 backdrop-blur">
        {errors.length > 0 && (
          <ul className="mb-3 space-y-1 text-sm text-red-700" role="alert">{errors.map((e) => <li key={e}>⚠️ {e}</li>)}</ul>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="design-reason" className="sr-only">What did you change?</label>
          <input id="design-reason" name="reason" required minLength={5} maxLength={300} placeholder="What did you change? (saved in the history)" className={`${input} max-w-md flex-1`} />
          <button disabled={!changed || errors.length > 0} className="rounded-full bg-brand-700 px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50">
            Publish design
          </button>
          {changed && <button type="button" onClick={() => setD(initial)} className="text-sm font-semibold text-slate-600 hover:underline">Discard changes</button>}
          {!changed && <span className="text-sm text-slate-500">No changes yet.</span>}
        </div>
      </div>
    </Form>
  );
}

function ThemeEditor({ theme, onChange }: { theme: Theme; onChange: (t: Theme) => void }) {
  const colour = (key: "brand" | "accent" | "background" | "text", label: string, help: string) => (
    <div>
      <label className="text-sm font-semibold text-ink" htmlFor={`c-${key}`}>{label}</label>
      <p className="text-xs text-slate-500">{help}</p>
      <div className="mt-1 flex items-center gap-2">
        <input id={`c-${key}`} type="color" value={theme[key]} onChange={(e) => onChange({ ...theme, [key]: e.target.value })} className="h-9 w-12 cursor-pointer rounded border border-slate-300" />
        <input aria-label={`${label} (hex)`} value={theme[key]} maxLength={7} onChange={(e) => onChange({ ...theme, [key]: e.target.value })} className={`${input} w-28 font-mono`} />
      </div>
    </div>
  );
  const brand = /^#[0-9a-f]{6}$/i.test(theme.brand) ? shades(theme.brand, 700) : null;
  const accent = /^#[0-9a-f]{6}$/i.test(theme.accent) ? shades(theme.accent, 400) : null;
  const radius = theme.radius === "square" ? "4px" : theme.radius === "soft" ? "10px" : "16px";
  const ok = (a: string, b: string) => /^#[0-9a-f]{6}$/i.test(a) && /^#[0-9a-f]{6}$/i.test(b) ? contrast(a, b).toFixed(1) : "—";

  return (
    <div className="mt-4 grid gap-6 lg:grid-cols-2">
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {colour("brand", "Main colour", "Header, buttons, links")}
          {colour("accent", "Accent colour", "Search button, badges, highlights")}
          {colour("background", "Page background", "Behind the content")}
          {colour("text", "Text colour", "Most of the writing")}
        </div>
        <fieldset>
          <legend className="text-sm font-semibold text-ink">Corners</legend>
          <div className="mt-1 flex gap-3 text-sm">
            {(["rounded", "soft", "square"] as const).map((r) => (
              <label key={r} className="flex items-center gap-1.5"><input type="radio" name="radius-ui" checked={theme.radius === r} onChange={() => onChange({ ...theme, radius: r })} className="accent-brand-700" /> {r === "rounded" ? "Round" : r === "soft" ? "Soft" : "Square"}</label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-sm font-semibold text-ink">Font</legend>
          <div className="mt-1 flex flex-wrap gap-3 text-sm">
            {([["inter", "Inter (default)"], ["noto", "Noto Sans"], ["system", "Phone's own font (fastest)"]] as const).map(([f, l]) => (
              <label key={f} className="flex items-center gap-1.5"><input type="radio" name="font-ui" checked={theme.font === f} onChange={() => onChange({ ...theme, font: f })} className="accent-brand-700" /> {l}</label>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">Amharic and Arabic always add their own Noto fonts.</p>
        </fieldset>
        <p className="text-xs text-slate-500">
          Readability (needs 4.5 or more): text on background {ok(theme.text, theme.background)} · white on main {ok("#ffffff", theme.brand)} · dark text on accent {ok(theme.accent, "#1f2933")}
        </p>
      </div>

      {/* Live preview */}
      <div aria-label="Preview" className="overflow-hidden ring-1 ring-slate-200" style={{ borderRadius: radius, background: theme.background, color: theme.text }}>
        <div className="flex items-center gap-2 px-3 py-2 text-xs text-white" style={{ background: brand?.[900] ?? theme.brand }}>
          <span className="font-bold">Marzeneb</span>
          <span className="flex-1 bg-white px-2 py-1 text-slate-400" style={{ borderRadius: radius }}>Search…</span>
          <span className="px-2 py-1 font-semibold" style={{ background: theme.accent, color: "#1f2933", borderRadius: radius }}>🔍</span>
        </div>
        <div className="px-3 py-1.5 text-xs text-white" style={{ background: brand?.[800] ?? theme.brand }}>☰ All · New arrivals · Services</div>
        <div className="grid grid-cols-2 gap-3 p-4">
          {[1, 2].map((i) => (
            <div key={i} className="bg-white p-3 shadow-sm" style={{ borderRadius: radius }}>
              <div className="aspect-[4/3]" style={{ background: brand?.[50], borderRadius: radius }} />
              <p className="mt-2 text-xs font-semibold" style={{ color: accent?.[700] }}>Category</p>
              <p className="text-sm font-semibold">Sample product {i}</p>
              <p className="text-sm font-bold">ETB 1,200</p>
            </div>
          ))}
        </div>
        <div className="flex gap-2 px-4 pb-4">
          <span className="px-4 py-1.5 text-xs font-semibold text-white" style={{ background: theme.brand, borderRadius: radius === "16px" ? "999px" : radius }}>Main button</span>
          <span className="px-4 py-1.5 text-xs font-semibold" style={{ background: theme.accent, color: "#1f2933", borderRadius: radius === "16px" ? "999px" : radius }}>Accent button</span>
        </div>
      </div>
    </div>
  );
}

function Text5Input({ value, onChange, max, label }: { value: Text5; onChange: (v: Text5) => void; max: number; label: string }) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-5">
      <legend className="sr-only">{label}</legend>
      {LOCALES5.map((l) => (
        <label key={l} className="text-xs text-slate-500">
          {LANG_LABEL[l]}{l === "en" ? " *" : ""}
          <input lang={l} dir={l === "ar" ? "rtl" : "ltr"} value={value[l] ?? ""} maxLength={max}
            onChange={(e) => onChange({ ...value, [l]: e.target.value })} className={`${input} mt-0.5`} />
        </label>
      ))}
    </fieldset>
  );
}

function AnnouncementEditor({ value, onChange }: { value: Announcement; onChange: (v: Announcement) => void }) {
  return (
    <div className="mt-3 space-y-3">
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" checked={value.enabled} onChange={(e) => onChange({ ...value, enabled: e.target.checked })} className="h-4 w-4 accent-brand-700" />
        Show the announcement bar
      </label>
      <Text5Input label="Announcement text" value={value.text} max={140} onChange={(text) => onChange({ ...value, text })} />
      <label className="block max-w-md text-xs text-slate-500">
        Link (optional)
        <input value={value.href ?? ""} maxLength={300} placeholder="/search?q=holiday" onChange={(e) => onChange({ ...value, href: e.target.value || null })} className={`${input} mt-0.5`} />
      </label>
    </div>
  );
}

function LinkList({ links, max, onChange }: { links: MenuLink[]; max: number; onChange: (v: MenuLink[]) => void }) {
  const update = (i: number, v: MenuLink) => onChange(links.map((l, j) => (j === i ? v : l)));
  return (
    <div className="mt-3 space-y-3">
      {links.map((l, i) => (
        <div key={i} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-48 flex-1 text-xs text-slate-500">
              Link
              <input value={l.href} maxLength={300} onChange={(e) => update(i, { ...l, href: e.target.value })} className={`${input} mt-0.5 font-mono`} />
            </label>
            <button type="button" className={small} disabled={i === 0} onClick={() => onChange(move(links, i, -1))} aria-label="Move up">↑</button>
            <button type="button" className={small} disabled={i === links.length - 1} onClick={() => onChange(move(links, i, 1))} aria-label="Move down">↓</button>
            <button type="button" className={`${small} text-red-700`} onClick={() => onChange(links.filter((_, j) => j !== i))}>Remove</button>
          </div>
          <div className="mt-2"><Text5Input label="Link text" value={l.label} max={40} onChange={(label) => update(i, { ...l, label })} /></div>
        </div>
      ))}
      {links.length < max && (
        <button type="button" className={small} onClick={() => onChange([...links, { href: "/", label: { en: "" } }])}>+ Add link</button>
      )}
    </div>
  );
}

function FooterEditor({ columns, onChange }: { columns: FooterColumn[]; onChange: (v: FooterColumn[]) => void }) {
  const update = (i: number, v: FooterColumn) => onChange(columns.map((c, j) => (j === i ? v : c)));
  return (
    <div className="mt-3 space-y-4">
      {columns.map((c, i) => (
        <div key={i} className="rounded-xl p-4 ring-1 ring-brand-100">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-ink">Column {i + 1}</p>
            <div className="flex gap-2">
              <button type="button" className={small} disabled={i === 0} onClick={() => onChange(move(columns, i, -1))} aria-label="Move left">←</button>
              <button type="button" className={small} disabled={i === columns.length - 1} onClick={() => onChange(move(columns, i, 1))} aria-label="Move right">→</button>
              <button type="button" className={`${small} text-red-700`} onClick={() => onChange(columns.filter((_, j) => j !== i))}>Remove column</button>
            </div>
          </div>
          <p className="mt-2 text-xs font-semibold text-slate-600">Title</p>
          <Text5Input label="Column title" value={c.title} max={40} onChange={(title) => update(i, { ...c, title })} />
          <LinkList links={c.links} max={10} onChange={(links) => update(i, { ...c, links })} />
        </div>
      ))}
      {columns.length < 5 && (
        <button type="button" className={small} onClick={() => onChange([...columns, { title: { en: "" }, links: [] }])}>+ Add column</button>
      )}
    </div>
  );
}

function HomeEditor({ sections, categories, onChange }: { sections: HomeSection[]; categories: { slug: string; name: string }[]; onChange: (v: HomeSection[]) => void }) {
  const hasSlideshow = sections.some((s) => s.type === "slideshow");
  const update = (i: number, v: HomeSection) => onChange(sections.map((s, j) => (j === i ? v : s)));
  return (
    <div className="mt-3 space-y-3">
      {sections.map((s, i) => (
        <div key={i} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
          <div className="flex flex-wrap items-end gap-2">
            {s.type === "slideshow" ? (
              <p className="flex-1 text-sm font-semibold">🖼️ Slideshow (your slides, paid banners, then new and popular items)</p>
            ) : (
              <label className="min-w-48 flex-1 text-xs text-slate-500">
                Row shows
                <select value={s.source} onChange={(e) => update(i, { ...s, source: e.target.value })} className={`${input} mt-0.5`}>
                  {ROW_SOURCES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                  <optgroup label="Popular in a category">
                    {categories.map((c) => <option key={c.slug} value={`category:${c.slug}`}>{c.name}</option>)}
                  </optgroup>
                </select>
              </label>
            )}
            <button type="button" className={small} disabled={i === 0} onClick={() => onChange(move(sections, i, -1))} aria-label="Move up">↑</button>
            <button type="button" className={small} disabled={i === sections.length - 1} onClick={() => onChange(move(sections, i, 1))} aria-label="Move down">↓</button>
            <button type="button" className={`${small} text-red-700`} onClick={() => onChange(sections.filter((_, j) => j !== i))}>Remove</button>
          </div>
          {s.type === "row" && (
            <div className="mt-2"><Text5Input label="Row title" value={s.title} max={60} onChange={(title) => update(i, { ...s, title })} /></div>
          )}
        </div>
      ))}
      <div className="flex gap-2">
        {sections.length < 15 && (
          <button type="button" className={small} onClick={() => onChange([...sections, { type: "row", source: "popular", title: { en: "" } }])}>+ Add product row</button>
        )}
        {!hasSlideshow && (
          <button type="button" className={small} onClick={() => onChange([{ type: "slideshow" }, ...sections])}>+ Add slideshow at the top</button>
        )}
      </div>
    </div>
  );
}
