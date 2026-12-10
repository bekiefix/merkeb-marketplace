import { useEffect, useState } from "react";
import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/admin.design.social";
import { AdminShell } from "../components/AdminShell";
import { SocialLinks } from "../components/SocialLinks";
import { requireStaff } from "../modules/admin/admin.server";
import { getHeaderUser } from "../modules/auth/session.server";
import { designErrorText, forgetDesignCache, getSocialSetup, removeSiteImages, uploadSiteImage } from "../modules/design/design.server";
import { displayHandle, linkFor, NETWORK_ID, NETWORKS, normalizeHandle, TEMPLATE, type NetworkDef } from "../modules/stores/social";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Social media icons — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "designer"]);
  const { supabase } = await getHeaderUser(request);
  const [{ networks, siteSocial }, { error }, { data: paths }] = await Promise.all([
    getSocialSetup(supabase),
    supabase.from("social_networks").select("id").limit(1),
    supabase.from("social_networks").select("id, icon_path"),
  ]);
  const iconPaths = Object.fromEntries(((paths as { id: string; icon_path: string | null }[] | null) ?? []).map((r) => [r.id, r.icon_path]));
  return data(
    { roles, ready: !error, networks, siteSocial, iconPaths },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

const HEX = /^#[0-9a-fA-F]{6}$/;

function socialError(m: string) {
  if (m.includes("INVALID_NETWORK")) return "Check the network: name 1–40 characters; link pattern must start with https://, have a / after the address and contain {handle} once.";
  const bad = /INVALID_([A-Z0-9_]+)/.exec(m)?.[1];
  if (bad) return `Please check the ${bad.toLowerCase()} username.`;
  return designErrorText(m);
}

export async function action({ request }: Route.ActionArgs) {
  const { headers } = await requireStaff(request, ["admin", "designer"]);
  const { supabase } = await getHeaderUser(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const reason = String(form.get("reason") ?? "").slice(0, 500);
  const fail = (message: string) => data({ error: message, ok: null as string | null }, { status: 400, headers });
  const done = (ok: string) => {
    forgetDesignCache();
    return data({ error: null as string | null, ok }, { headers });
  };

  if (intent === "save" || intent === "add") {
    const isNew = intent === "add";
    const name = String(form.get("name") ?? "").trim();
    const id = isNew
      ? name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "n$1").slice(0, 20)
      : String(form.get("id") ?? "");
    if (!NETWORK_ID.test(id)) return fail("Give the network a name that starts with a letter (it becomes its id, e.g. “Threads” → threads).");
    if (isNew && (NETWORKS as readonly { id: string }[]).some((n) => n.id === id)) return fail("That network already exists.");
    const template = String(form.get("template") ?? "").trim();
    const builtin = (NETWORKS as readonly { id: string }[]).some((n) => n.id === id);
    if (!builtin && !TEMPLATE.test(template)) return fail("Link pattern: like https://www.threads.net/@{handle} — https only, with {handle} where the username goes.");
    const bg = String(form.get("bg") ?? "").trim();
    const net: Record<string, unknown> = {
      id, name, link_template: builtin ? null : template, prefix: form.get("prefix") === "@" ? "@" : "",
      placeholder: String(form.get("placeholder") ?? "").slice(0, 60), help: String(form.get("help") ?? "").slice(0, 160),
      bg_color: form.get("noBg") === "on" ? null : HEX.test(bg) ? bg : null,
    };
    const file = form.get("icon");
    let uploaded: string | null = null;
    if (file && typeof file === "object" && (file as File).size > 0) {
      const up = await uploadSiteImage(supabase, file, "social");
      if (up.error) return fail(up.error);
      uploaded = up.path;
      net.icon_path = uploaded;
    } else if (form.get("removeIcon") === "on") {
      net.icon_path = "";
    }
    const { data: old, error } = await supabase.rpc("designer_save_network", { net, reason });
    if (error) {
      if (uploaded) await removeSiteImages(supabase, [uploaded]);
      return fail(socialError(error.message));
    }
    if (old) await removeSiteImages(supabase, [old as string]); // the replaced icon file
    return done(isNew ? `Added ${name}. Sellers can now add their ${name} username.` : `Saved ${name}.`);
  }
  if (intent === "hide" || intent === "show") {
    const { error } = await supabase.rpc("designer_hide_network", { target: String(form.get("id") ?? ""), hide: intent === "hide", reason });
    if (error) return fail(socialError(error.message));
    return done(intent === "hide" ? "Hidden. Sellers' usernames are kept and come back if you show it again." : "Shown again.");
  }
  if (intent === "move") {
    const ids = String(form.get("order") ?? "").split(",").filter((x) => NETWORK_ID.test(x));
    const { error } = await supabase.rpc("designer_order_networks", { ids });
    if (error) return fail(socialError(error.message));
    return done("Order saved.");
  }
  if (intent === "site") {
    const { networks } = await getSocialSetup(supabase);
    const links: Record<string, string> = {};
    const bad: string[] = [];
    for (const n of networks.filter((x) => x.enabled)) {
      const clean = normalizeHandle(n.id, String(form.get(`site_${n.id}`) ?? "").slice(0, 300), n);
      if (clean === null) bad.push(n.name);
      else if (clean) links[n.id] = clean;
    }
    if (bad.length) return fail(`Please check: ${bad.join(", ")}.`);
    const { error } = await supabase.rpc("designer_set_site_social", { links, reason });
    if (error) return fail(socialError(error.message));
    return done("Marzeneb's accounts saved. They show in the footer.");
  }
  return fail("Unknown action.");
}

const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

/** The icon at the sizes buyers see, updating as soon as a file is picked. */
function IconPreview({ def, file, bg, noBg }: { def: NetworkDef; file: File | null; bg: string; noBg: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return setUrl(null);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const live: NetworkDef = { ...def, iconUrl: url ?? def.iconUrl, bg: noBg ? null : HEX.test(bg) ? bg : def.bg };
  return (
    <div className="flex items-center gap-4 rounded-xl bg-slate-50 p-3">
      <PreviewDot def={live} px={28} />
      <PreviewDot def={live} px={32} />
      <div className="rounded-lg bg-brand-900 p-2"><PreviewDot def={live} px={32} /></div>
      <PreviewDot def={live} px={48} />
      <span className="text-xs text-slate-500">Real sizes: store page, listing, dark footer, share pop-up</span>
    </div>
  );
}

function PreviewDot({ def, px }: { def: NetworkDef; px: number }) {
  const style = { width: px, height: px, backgroundColor: def.bg ?? (def.iconUrl ? "transparent" : "#334155") };
  return (
    <span className="flex shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-bold text-white" style={style}>
      {def.iconUrl ? <img src={def.iconUrl} alt="" style={{ width: def.bg ? px / 2 : px, height: def.bg ? px / 2 : px }} className="object-contain" /> : def.name.slice(0, 1)}
    </span>
  );
}

function NetworkForm({ def, isNew, busy, ready }: { def: NetworkDef; isNew: boolean; busy: boolean; ready: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [bg, setBg] = useState(def.bg ?? "#0f4c4a");
  const [noBg, setNoBg] = useState(!isNew && !def.bg);
  return (
    <Form method="post" encType="multipart/form-data" className="space-y-3" key={def.id + String(def.iconUrl)}>
      <input type="hidden" name="intent" value={isNew ? "add" : "save"} />
      {!isNew && <input type="hidden" name="id" value={def.id} />}
      <IconPreview def={def} file={file} bg={bg} noBg={noBg} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold text-ink">Name
          <input name="name" required maxLength={40} defaultValue={def.name} className={field} placeholder="Threads" />
        </label>
        <label className="block text-sm font-semibold text-ink">Icon (SVG, PNG or WebP, square, under 200 KB)
          <input name="icon" type="file" accept="image/svg+xml,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={`${field} p-1.5`} />
        </label>
        <div className="text-sm font-semibold text-ink">Circle colour
          <div className="mt-1 flex items-center gap-2">
            <input type="color" value={bg} onChange={(e) => { setBg(e.target.value); setNoBg(false); }} aria-label="Circle colour" className="h-9 w-12 rounded border border-slate-300" />
            <input name="bg" value={bg} onChange={(e) => setBg(e.target.value)} pattern="#[0-9a-fA-F]{6}" className={`${field} mt-0 w-28 font-mono`} />
            <label className="flex items-center gap-1 text-xs font-normal"><input type="checkbox" name="noBg" checked={noBg} onChange={(e) => setNoBg(e.target.checked)} /> None (icon fills the circle)</label>
          </div>
        </div>
        {!isNew && def.iconUrl && (
          <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" name="removeIcon" /> Remove uploaded icon (use the built-in one)</label>
        )}
        {!def.builtin && (
          <>
            <label className="block text-sm font-semibold text-ink sm:col-span-2">Link pattern
              <input name="template" required defaultValue={def.template ?? ""} dir="ltr" placeholder="https://www.threads.net/@{handle}" className={`${field} font-mono`} />
              <span className="mt-0.5 block text-xs font-normal text-slate-500">Put <code>{"{handle}"}</code> where the username goes. Buyers are only ever sent to this address.</span>
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="prefix" value="@" defaultChecked={def.prefix === "@"} /> Show usernames with @</label>
          </>
        )}
        <label className="block text-sm font-semibold text-ink">Example shown to sellers
          <input name="placeholder" maxLength={60} defaultValue={def.placeholder} className={field} />
        </label>
        <label className="block text-sm font-semibold text-ink">Help text for sellers
          <input name="help" maxLength={160} defaultValue={def.help} className={field} />
        </label>
        <label className="block text-sm font-semibold text-ink sm:col-span-2">What changed (saved in the history)
          <input name="reason" required minLength={5} maxLength={300} className={field} placeholder={isNew ? "e.g. Add Threads" : "e.g. New TikTok icon"} />
        </label>
      </div>
      <button disabled={busy || !ready} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">
        {isNew ? "Add network" : "Save"}
      </button>
    </Form>
  );
}

const NEW_NETWORK: NetworkDef = {
  id: "", name: "", builtin: false, enabled: true, sort: 0, iconUrl: null, bg: "#0f4c4a", template: "", prefix: "@", placeholder: "", help: "",
};

export default function DesignSocial({ loaderData, actionData }: Route.ComponentProps) {
  const { roles, ready, networks, siteSocial } = loaderData;
  const busy = useNavigation().state === "submitting";
  const [open, setOpen] = useState<string | null>(null);
  const ordered = [...networks].sort((a, b) => a.sort - b.sort);
  const order = ordered.map((n) => n.id);
  const moved = (i: number, by: number) => {
    const next = [...order];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    return next.join(",");
  };
  const current = Object.fromEntries(siteSocial.map((l) => [l.network, l.network === "whatsapp" ? displayHandle(l.network, l.handle) : l.handle]));
  const sample = ordered.filter((n) => n.enabled).map((n) => ({ network: n.id, handle: n.id === "website" ? "https://marzeneb.et" : n.id === "whatsapp" ? "251911223344" : n.id === "youtube" ? "@marzeneb" : n.id === "linkedin" ? "company/marzeneb" : "marzeneb" }));

  return (
    <AdminShell roles={roles} active="/admin/design" title="🔗 Social media icons">
      <a href="/admin/design" className="text-sm font-semibold text-brand-700">← Site design</a>
      {!ready && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">Run migration 0047 first (Supabase → SQL Editor).</p>}
      {actionData?.error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.error}</p>}
      {actionData?.ok && <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ {actionData.ok}</p>}

      <section className="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-lg font-bold text-ink">How buyers see them now</h2>
        <div className="mt-2 rounded-xl bg-cream px-3"><SocialLinks links={sample} showMarzeneb={false} /></div>
      </section>

      <section className="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-lg font-bold text-ink">Networks ({ordered.filter((n) => n.enabled).length} shown)</h2>
        <p className="mt-1 text-sm text-slate-600">Sellers choose from these on Seller → Social links. Hiding a network keeps everyone's usernames; showing it again brings them back.</p>
        <ul className="mt-4 divide-y divide-slate-100">
          {ordered.map((n, i) => (
            <li key={n.id} className="py-3">
              <div className="flex flex-wrap items-center gap-3">
                <PreviewDot def={n} px={32} />
                <div className="min-w-0 flex-1">
                  <p className={`font-semibold ${n.enabled ? "text-ink" : "text-slate-400 line-through"}`}>{n.name}</p>
                  <p className="truncate text-xs text-slate-500" dir="ltr">
                    {n.builtin ? "Built-in" : n.template} {n.builtin ? "" : `→ e.g. ${linkFor(n.id, "abebe", n) || "?"}`}
                  </p>
                </div>
                <Form method="post" className="flex gap-1">
                  <input type="hidden" name="intent" value="move" />
                  <button name="order" value={i > 0 ? moved(i, -1) : order.join(",")} disabled={i === 0 || busy} aria-label={`Move ${n.name} up`} className="rounded-lg px-2 py-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30">↑</button>
                  <button name="order" value={i < order.length - 1 ? moved(i, 1) : order.join(",")} disabled={i === order.length - 1 || busy} aria-label={`Move ${n.name} down`} className="rounded-lg px-2 py-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30">↓</button>
                </Form>
                <button type="button" onClick={() => setOpen(open === n.id ? null : n.id)} className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-800">
                  {open === n.id ? "Close" : "Edit"}
                </button>
                <Form method="post" className="flex gap-1" onSubmit={(e) => {
                  const why = window.prompt(n.enabled ? `Why hide ${n.name}? (saved in the history)` : `Why show ${n.name} again?`);
                  if (!why || why.trim().length < 5) { e.preventDefault(); return; }
                  (e.currentTarget.elements.namedItem("reason") as HTMLInputElement).value = why;
                }}>
                  <input type="hidden" name="intent" value={n.enabled ? "hide" : "show"} />
                  <input type="hidden" name="id" value={n.id} />
                  <input type="hidden" name="reason" value="" />
                  <button disabled={busy} className={`rounded-full px-3 py-1 text-xs font-semibold ${n.enabled ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}>
                    {n.enabled ? "Hide" : "Show"}
                  </button>
                </Form>
              </div>
              {open === n.id && <div className="mt-3 rounded-xl p-4 ring-1 ring-slate-200"><NetworkForm def={n} isNew={false} busy={busy} ready={ready} /></div>}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-lg font-bold text-ink">➕ Add a network</h2>
        <p className="mt-1 text-sm text-slate-600">For example Threads, Pinterest, Snapchat or Viber. Sellers type only their username; the link is always built from your pattern.</p>
        <div className="mt-4"><NetworkForm def={NEW_NETWORK} isNew busy={busy} ready={ready} /></div>
      </section>

      <section className="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-lg font-bold text-ink">Marzeneb's own accounts (footer)</h2>
        <p className="mt-1 text-sm text-slate-600">Leave a box empty to hide it.</p>
        <Form method="post" className="mt-4 space-y-3">
          <input type="hidden" name="intent" value="site" />
          {ordered.filter((n) => n.enabled).map((n) => (
            <label key={n.id} className="grid items-center gap-2 text-sm font-semibold text-ink sm:grid-cols-[11rem_1fr]">
              <span className="flex items-center gap-2"><PreviewDot def={n} px={24} /> {n.name}</span>
              <input name={`site_${n.id}`} dir="ltr" maxLength={300} defaultValue={current[n.id] ?? ""} placeholder={n.placeholder} className={`${field} mt-0`} />
            </label>
          ))}
          <input name="reason" required minLength={5} maxLength={300} placeholder="What changed (saved in the history)" className={field} />
          <button disabled={busy || !ready} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">Save accounts</button>
        </Form>
      </section>
    </AdminShell>
  );
}
