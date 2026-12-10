import { useRef, useState } from "react";
import { data, Form, redirect, useNavigation, useSubmit } from "react-router";
import type { Route } from "./+types/admin.design";
import { AdminShell } from "../components/AdminShell";
import { DesignEditor } from "../components/DesignEditor";
import { WatchLayoutEditor } from "../components/WatchLayoutEditor";
import { PhotoCropper } from "../components/PhotoCropper";
import { getHeaderUser } from "../modules/auth/session.server";
import { requireStaff } from "../modules/admin/admin.server";
import { cleanDesign, cleanWatch, LOCALES5, type SiteDesign } from "../modules/design/design";
import { designErrorText, forgetDesignCache, removeSiteImages, siteImageUrl, uploadSiteImage } from "../modules/design/design.server";
import { facebookLoginEnabled } from "../lib/facebook-auth.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Site design — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type SlideRow = { id: string; image_path: string; link: string | null; alt: Record<string, string>; sort: number; active: boolean; starts_at: string | null; ends_at: string | null };

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "designer"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const [{ data: design, error }, { data: versions }, { data: slides }, { data: cats }] = await Promise.all([
    supabase.from("site_design").select("*").maybeSingle(),
    supabase.from("site_design_versions").select("id, saved_at, note").order("id", { ascending: false }).limit(30),
    supabase.from("home_slides").select("id, image_path, link, alt, sort, active, starts_at, ends_at").order("sort").order("created_at"),
    supabase.from("categories").select("slug, name, parent_id, department").order("department").order("sort_order"),
  ]);
  if (error || !design) throw new Response("Run migration 0036 first (Supabase → SQL Editor).", { status: 500, headers });
  const d = design as SiteDesign;
  return data(
    {
      headerUser, roles,
      design: { theme: d.theme, announcement: d.announcement, menu: d.menu, footer: d.footer, home: d.home },
      watch: cleanWatch((design as { watch?: unknown }).watch),
      facebookSwitch: (design as { facebook_login?: boolean }).facebook_login !== false,
      facebookInSupabase: await facebookLoginEnabled(),
      logoUrl: siteImageUrl(d.logo_path),
      hasLogo: !!d.logo_path,
      versions: (versions as { id: number; saved_at: string; note: string | null }[] | null) ?? [],
      slides: ((slides as SlideRow[] | null) ?? []).map((s) => ({ ...s, url: siteImageUrl(s.image_path) })),
      categories: ((cats as { slug: string; name: string; parent_id: number | null }[] | null) ?? []).map((c) => ({ slug: c.slug, name: c.parent_id ? `  ↳ ${c.name}` : c.name })),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const text5 = (form: FormData, prefix: string) =>
  Object.fromEntries(LOCALES5.map((l) => [l, String(form.get(`${prefix}_${l}`) ?? "").trim().slice(0, 140)]).filter(([, v]) => v));
const when = (v: FormDataEntryValue | null) => (typeof v === "string" && v ? new Date(v).toISOString() : null);

export async function action({ request }: Route.ActionArgs) {
  const { headers } = await requireStaff(request, ["admin", "designer"]);
  const { supabase } = await getHeaderUser(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const reason = String(form.get("reason") ?? "");
  const fail = (message: string) => data({ error: message, ok: null as string | null }, { status: 400, headers });
  const done = (ok: string) => {
    forgetDesignCache();
    return data({ error: null as string | null, ok }, { headers });
  };

  const { data: cur } = await supabase.from("site_design").select("theme, logo_path, announcement, menu, footer, home").maybeSingle();
  const current = cur as SiteDesign | null;
  if (!current) return fail("Run migration 0036 first.");
  const save = (next: Omit<SiteDesign, "logo_path">, logo: string | null, why: string) =>
    supabase.rpc("designer_save_design", {
      new_theme: next.theme, new_logo_path: logo, new_announcement: next.announcement, new_menu: next.menu,
      new_footer: next.footer, new_home: next.home, reason: why,
    });

  if (intent === "save") {
    let raw: unknown;
    try { raw = JSON.parse(String(form.get("design") ?? "")); } catch { return fail("The design could not be read. Reload and try again."); }
    const { design, errors } = cleanDesign(raw);
    if (errors.length) return fail(errors.join(" "));
    const { error } = await save(design, current.logo_path, reason);
    return error ? fail(designErrorText(error.message)) : done("Published. Visitors see the new design within a minute.");
  }

  if (intent === "facebook_login") {
    const { error } = await supabase.rpc("designer_set_facebook_login", { turn_on: form.get("on") === "1", reason: reason || "Sign-in buttons" });
    return error ? fail(designErrorText(error.message)) : done(form.get("on") === "1" ? "“Continue with Facebook” switched on." : "“Continue with Facebook” switched off.");
  }

  if (intent === "save_watch") {
    let raw: unknown;
    try { raw = JSON.parse(String(form.get("watch") ?? "")); } catch { return fail("The layout could not be read. Reload and try again."); }
    const { error } = await supabase.rpc("designer_save_watch", { new_watch: cleanWatch(raw), reason });
    return error ? fail(designErrorText(error.message)) : done("Watch layout published. Visitors see it within a minute.");
  }

  if (intent === "logo" || intent === "remove_logo") {
    let path: string | null = null;
    if (intent === "logo") {
      const up = await uploadSiteImage(supabase, form.get("logo"), "logo");
      if (up.error) return fail(up.error);
      path = up.path;
    }
    const { error } = await save(current, path, reason || (path ? "New logo" : "Back to the built-in logo"));
    if (error) {
      await removeSiteImages(supabase, [path]);
      return fail(designErrorText(error.message));
    }
    // The old logo file stays in the history only as a name — it can be restored only while the file exists, so keep it.
    return done(path ? "Logo changed." : "Back to the built-in logo.");
  }

  if (intent === "restore") {
    const { error } = await supabase.rpc("designer_restore_design", { version_id: Number(form.get("id")), reason });
    return error ? fail(designErrorText(error.message)) : done("Earlier version restored.");
  }

  if (intent === "slide_add") {
    const up = await uploadSiteImage(supabase, form.get("image"), "slides");
    if (up.error) return fail(up.error);
    const { error } = await supabase.rpc("designer_save_slide", {
      target: null, new_image_path: up.path, new_link: String(form.get("link") ?? ""), new_alt: text5(form, "alt"),
      new_sort: Number(form.get("sort") ?? 0) || 0, is_active: true, new_starts: when(form.get("starts")), new_ends: when(form.get("ends")),
    });
    if (error) {
      await removeSiteImages(supabase, [up.path]);
      return fail(designErrorText(error.message));
    }
    return done("Slide added.");
  }

  if (intent === "slide_update") {
    const id = String(form.get("id") ?? "");
    const { data: row } = await supabase.from("home_slides").select("image_path").eq("id", id).maybeSingle();
    if (!row) return fail("Slide not found.");
    const { error } = await supabase.rpc("designer_save_slide", {
      target: id, new_image_path: row.image_path, new_link: String(form.get("link") ?? ""), new_alt: text5(form, "alt"),
      new_sort: Number(form.get("sort") ?? 0) || 0, is_active: form.get("active") === "on", new_starts: when(form.get("starts")), new_ends: when(form.get("ends")),
    });
    return error ? fail(designErrorText(error.message)) : done("Slide saved.");
  }

  if (intent === "slide_delete") {
    const { data: path, error } = await supabase.rpc("designer_delete_slide", { target: String(form.get("id") ?? "") });
    if (error) return fail(designErrorText(error.message));
    await removeSiteImages(supabase, [path as string | null]);
    return done("Slide deleted.");
  }

  throw redirect("/admin/design", { headers });
}

const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm";
const local = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 16) : "");

export default function AdminDesign({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, design, watch, facebookSwitch, facebookInSupabase, logoUrl, hasLogo, versions, slides, categories } = loaderData;
  const busy = useNavigation().state === "submitting";

  return (
    <div className="flex flex-col">
      <AdminShell roles={roles} active="/admin/design" title="Site design">
        <p className="mt-2 max-w-3xl text-slate-600">
          Change how Marzeneb looks — no code needed. Every time you publish, the old design is kept below so you can undo.
          Visitors see changes within about a minute.
        </p>
        <nav className="mt-4 flex flex-wrap gap-2 text-sm" aria-label="Jump to">
          {[["#theme", "Colours"], ["#logo", "Logo"], ["#announcement", "Announcement"], ["#menu", "Menu"], ["#footer", "Footer"], ["#home", "Home rows"], ["#watch", "Watch page"], ["#signin", "Sign-in buttons"], ["/admin/design/social", "Social icons"], ["#slides", "Slides"], ["#history", "History"]].map(([h, l]) => (
            <a key={h} href={h} className="rounded-full bg-white px-3 py-1 font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50">{l}</a>
          ))}
          <a href="/admin/banners" className="rounded-full bg-gold-100 px-3 py-1 font-semibold text-gold-900 ring-1 ring-gold-200">📣 Banner ads to review</a>
        </nav>

        {actionData?.error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.error}</p>}
        {actionData?.ok && <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ {actionData.ok}</p>}

        <section id="logo" className="mt-6 rounded-2xl bg-white p-5 ring-1 ring-brand-100">
          <h2 className="text-xl font-bold text-ink">🏷️ Logo</h2>
          <div className="mt-3 flex flex-wrap items-center gap-6">
            <div className="flex h-16 items-center rounded-lg bg-brand-900 px-4">
              {logoUrl ? <img src={logoUrl} alt="Current logo" className="h-10 w-auto max-w-48 object-contain" /> : <span className="text-sm text-white">Built-in Marzeneb logo</span>}
            </div>
            <Form method="post" encType="multipart/form-data" className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="intent" value="logo" />
              <label className="text-xs text-slate-500">
                New logo (PNG or WebP with a transparent background, under 500 KB; it sits on the dark header)
                <input name="logo" type="file" required accept="image/png,image/webp,image/jpeg" className="mt-1 block text-sm" />
              </label>
              <input name="reason" required minLength={5} placeholder="Why? (e.g. New brand logo)" className={`${input} w-56`} />
              <button disabled={busy} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">Upload logo</button>
            </Form>
            {hasLogo && (
              <Form method="post">
                <input type="hidden" name="intent" value="remove_logo" />
                <input type="hidden" name="reason" value="Back to the built-in logo" />
                <button className="text-sm font-semibold text-red-700 hover:underline">Use the built-in logo</button>
              </Form>
            )}
          </div>
        </section>

        <DesignEditor key={JSON.stringify(design)} initial={design} categories={categories} />

        <WatchLayoutEditor key={JSON.stringify(watch)} initial={watch} />

        <section id="signin" className="mt-8 rounded-2xl bg-white p-5 ring-1 ring-brand-100">
          <h2 className="text-xl font-bold text-ink">🔐 Sign-in buttons</h2>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
            <div className="min-w-0">
              <p className="font-semibold text-ink">“Continue with Facebook”</p>
              <p className="mt-0.5 text-sm text-slate-600">
                Switch: <strong className={facebookSwitch ? "text-green-700" : "text-slate-500"}>{facebookSwitch ? "On" : "Off"}</strong> ·
                Facebook in Supabase: <strong className={facebookInSupabase ? "text-green-700" : "text-red-700"}>{facebookInSupabase ? "enabled" : "not enabled"}</strong> ·
                Buyers see the button: <strong>{facebookSwitch && facebookInSupabase ? "yes" : "no"}</strong>
              </p>
              {!facebookInSupabase && <p className="mt-1 text-xs text-slate-500">To show it, an admin also enables Facebook in Supabase → Authentication → Sign In / Providers (see the guide, section 21).</p>}
            </div>
            <Form method="post" className="flex items-center gap-2">
              <input type="hidden" name="intent" value="facebook_login" />
              <input type="hidden" name="on" value={facebookSwitch ? "0" : "1"} />
              <input type="hidden" name="reason" value={facebookSwitch ? "Turn off Continue with Facebook" : "Turn on Continue with Facebook"} />
              <button role="switch" aria-checked={facebookSwitch} aria-label="Continue with Facebook"
                className={`relative h-7 w-12 rounded-full transition ${facebookSwitch ? "bg-green-600" : "bg-slate-300"}`}>
                <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${facebookSwitch ? "start-[1.375rem]" : "start-0.5"}`} />
              </button>
            </Form>
          </div>
        </section>

        <section id="slides" className="mt-8 rounded-2xl bg-white p-5 ring-1 ring-brand-100">
          <h2 className="text-xl font-bold text-ink">🖼️ Slideshow pictures</h2>
          <p className="mt-1 text-sm text-slate-600">
            Wide pictures (3 : 1, saved at 1500 × 500) at the top of the home page. Put important words in the middle — phones show the middle part bigger.
            Paid seller banners are added after yours (see Banner ads). When there are no pictures, a welcome slide is shown.
          </p>
          <SlideAdd busy={busy} />
          <ul className="mt-6 space-y-4">
            {slides.map((s) => (
              <li key={s.id} className="grid gap-4 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200 md:grid-cols-[18rem_1fr]">
                {s.url && <img src={s.url} alt="" className="aspect-[3/1] w-full rounded-lg object-cover" />}
                <Form method="post" className="space-y-2 text-sm">
                  <input type="hidden" name="id" value={s.id} />
                  <SlideFields link={s.link} alt={s.alt} sort={s.sort} starts={local(s.starts_at)} ends={local(s.ends_at)} />
                  <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={s.active} className="accent-brand-700" /> Showing</label>
                  <div className="flex gap-3">
                    <button name="intent" value="slide_update" className="rounded-full bg-brand-700 px-4 py-1.5 text-xs font-semibold text-white">Save slide</button>
                    <button name="intent" value="slide_delete" className="text-xs font-semibold text-red-700 hover:underline"
                      onClick={(e) => !confirm("Delete this slide and its picture?") && e.preventDefault()}>Delete</button>
                  </div>
                </Form>
              </li>
            ))}
          </ul>
        </section>

        <section id="history" className="mt-8 rounded-2xl bg-white p-5 ring-1 ring-brand-100">
          <h2 className="text-xl font-bold text-ink">↩️ History (undo)</h2>
          <p className="mt-1 text-sm text-slate-600">Each line is the design as it was before a change. “Restore” puts it back (and keeps today's design here too).</p>
          {versions.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No saved changes yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {versions.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <span><span className="font-mono text-xs text-slate-500">#{v.id}</span> {new Date(v.saved_at).toLocaleString("en-GB")} — {v.note}</span>
                  <Form method="post" className="flex gap-2">
                    <input type="hidden" name="intent" value="restore" />
                    <input type="hidden" name="id" value={v.id} />
                    <input type="hidden" name="reason" value="Undo" />
                    <button className="rounded-full border border-brand-300 px-3 py-1 text-xs font-semibold text-brand-800 hover:bg-brand-50">Restore</button>
                  </Form>
                </li>
              ))}
            </ul>
          )}
        </section>
      </AdminShell>
    </div>
  );
}

function SlideFields({ link, alt, sort, starts, ends }: { link: string | null; alt: Record<string, string>; sort: number; starts: string; ends: string }) {
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-[1fr_6rem]">
        <label className="text-xs text-slate-500">Link when clicked (optional)
          <input name="link" defaultValue={link ?? ""} maxLength={300} placeholder="/d/service" className={`${input} mt-0.5 font-mono`} />
        </label>
        <label className="text-xs text-slate-500">Order
          <input name="sort" type="number" defaultValue={sort} className={`${input} mt-0.5`} />
        </label>
      </div>
      <div className="grid gap-2 sm:grid-cols-5">
        {LOCALES5.map((l) => (
          <label key={l} className="text-xs text-slate-500">Description ({l}){l === "en" ? " *" : ""}
            <input name={`alt_${l}`} lang={l} defaultValue={alt[l] ?? ""} maxLength={140} required={l === "en"} className={`${input} mt-0.5`} />
          </label>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-slate-500">Show from (optional)<input name="starts" type="datetime-local" defaultValue={starts} className={`${input} mt-0.5`} /></label>
        <label className="text-xs text-slate-500">Until (optional)<input name="ends" type="datetime-local" defaultValue={ends} className={`${input} mt-0.5`} /></label>
      </div>
    </>
  );
}

function SlideAdd({ busy }: { busy: boolean }) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const submit = useSubmit();
  const ref = useRef<HTMLFormElement>(null);
  return (
    <form ref={ref} className="mt-4 space-y-3 rounded-xl p-4 ring-1 ring-brand-100"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blob) return;
        const fd = new FormData(e.currentTarget);
        fd.set("intent", "slide_add");
        fd.set("image", new File([blob], `slide.${blob.type === "image/webp" ? "webp" : "jpg"}`, { type: blob.type }));
        submit(fd, { method: "post", encType: "multipart/form-data" });
      }}>
      <p className="text-sm font-bold text-ink">Add a slide</p>
      <PhotoCropper label="Slide picture" shape="wide" currentUrl={null} onChange={setBlob} />
      <SlideFields link={null} alt={{}} sort={0} starts="" ends="" />
      <button disabled={busy || !blob} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50">Add slide</button>
    </form>
  );
}
