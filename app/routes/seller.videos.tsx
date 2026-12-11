import { useState } from "react";
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.videos";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { inspectVideoLink } from "../modules/videos/videos.server";
import { deleteQueuedFiles } from "../modules/videos/stream.server";
import { PLATFORM_NAME, thumbnailFor, type Platform } from "../modules/videos/videos";

export function meta({}: Route.MetaArgs) {
  return [{ title: "My videos — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type Row = {
  id: string; platform: Platform; video_ref: string; title: string; caption: string | null; thumbnail_url: string | null;
  status: string; removed_reason: string | null; failure_reason?: string | null; views: number; likes: number; buy_clicks: number; created_at: string;
  store_video_items: { listing_id: string; position: number }[];
};
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/seller/videos", { headers });
  const store = await requireMyStore(supabase, user.id, headers);
  const [{ data: listings }, { data: videos, error }] = await Promise.all([
    supabase.from("listings").select("id, title, department").eq("store_id", store.id).eq("status", "active").order("title").limit(500),
    supabase.from("store_videos").select("*, store_video_items(listing_id, position)").eq("owner_id", user.id).is("affiliate_id", null).order("created_at", { ascending: false }).limit(500),
  ]);
  return data(
    {
      headerUser,
      ready: !error,
      store: { slug: store.slug as string },
      listings: (listings as { id: string; title: string; department: string }[] | null) ?? [],
      videos: ((videos as Row[] | null) ?? []).map((v) => ({
        ...v,
        thumb: thumbnailFor(v.platform, v.video_ref, v.thumbnail_url),
        tagged: [...v.store_video_items].sort((a, b) => a.position - b.position).map((i) => i.listing_id),
      })),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

function errorText(m: string) {
  if (m.includes("TAG_1_TO_5")) return "Tag at least 1 and at most 5 of your products or services.";
  if (m.includes("NOT_YOUR_LISTING")) return "You can only tag your own active listings.";
  if (m.includes("ALREADY_ADDED")) return "This video is already on your store.";
  if (m.includes("INVALID_VIDEO")) return "Check the title (1–150 characters) and the caption (up to 500).";
  if (m.includes("TOO_MANY")) return "You added many videos today. Please try again tomorrow.";
  if (m.includes("STORE_NOT_FOUND")) return "Your store must be active to add videos.";
  return "This can't be done now. Reload the page and try again.";
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const ids = form.getAll("listing").map(String).filter((x) => UUID.test(x));
  const title = String(form.get("title") ?? "").trim();
  const caption = String(form.get("caption") ?? "").trim();
  const fail = (m: string) => data({ error: m, ok: null as string | null }, { status: 400, headers });
  const ok = (m: string) => data({ error: null as string | null, ok: m }, { headers });

  if (intent === "add") {
    const info = await inspectVideoLink(String(form.get("link") ?? ""));
    if (!info) return fail("Paste a public video link from YouTube (watch, youtu.be or Shorts), TikTok (tiktok.com/@shop/video/… or vm.tiktok.com/…), Facebook (…/videos/…, /watch?v=…, /reel/…, fb.watch/…) or Snapchat Spotlight (snapchat.com/spotlight/… or t.snapchat.com/…).");
    if (!title && !info.title) return fail("Please type a title for this video (Facebook and Snapchat don't share it with other sites).");
    const { error } = await supabase.rpc("seller_add_video", {
      new_platform: info.platform, new_ref: info.ref, is_vertical: info.vertical,
      new_title: title || info.title || "Video", new_caption: caption || null, new_thumbnail: info.thumbnail, listing_ids: ids,
    });
    return error ? fail(errorText(error.message)) : ok("Video added. Buyers can watch it now on your store's Videos tab and in Watch.");
  }
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) return fail("Video not found.");
  if (intent === "update") {
    const { error } = await supabase.rpc("seller_update_video", { target: id, new_title: title, new_caption: caption || null, listing_ids: ids });
    return error ? fail(errorText(error.message)) : ok("Saved.");
  }
  if (intent === "delete") {
    const { error } = await supabase.rpc("seller_delete_video", { target: id });
    if (error) return fail(errorText(error.message));
    await deleteQueuedFiles().catch(() => {}); // uploaded videos: the file is deleted at Cloudflare Stream too
    return ok("Video deleted from Marzeneb.");
  }
  return fail("Unknown action.");
}

const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

function TagPicker({ listings, selected }: { listings: { id: string; title: string; department: string }[]; selected: string[] }) {
  const [chosen, setChosen] = useState<string[]>(selected);
  const [q, setQ] = useState("");
  const shown = listings.filter((l) => chosen.includes(l.id) || l.title.toLowerCase().includes(q.toLowerCase())).slice(0, 60);
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-ink">Tag products or services shown in the video ({chosen.length}/5)</legend>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search my listings…" aria-label="Search my listings" className={field} />
      <ul className="mt-2 max-h-52 space-y-1 overflow-y-auto rounded-lg bg-slate-50 p-2 text-sm ring-1 ring-slate-200">
        {shown.map((l) => {
          const on = chosen.includes(l.id);
          return (
            <li key={l.id}>
              <label className={`flex items-center gap-2 rounded px-2 py-1 ${on ? "bg-brand-50" : ""}`}>
                <input type="checkbox" name="listing" value={l.id} checked={on} disabled={!on && chosen.length >= 5}
                  onChange={() => setChosen((c) => (on ? c.filter((x) => x !== l.id) : [...c, l.id]))} className="accent-brand-700" />
                <span className="truncate">{l.title}</span>
                <span className="ms-auto text-xs text-slate-500">{l.department === "service" ? "Service" : l.department === "digital" ? "Digital" : "Product"}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

export default function SellerVideos({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, ready, store, listings, videos } = loaderData;
  const busy = useNavigation().state === "submitting";
  const [editing, setEditing] = useState<string | null>(null);
  const totals = videos.reduce((a, v) => ({ views: a.views + Number(v.views), likes: a.likes + Number(v.likes), buys: a.buys + Number(v.buy_clicks) }), { views: 0, likes: 0, buys: 0 });

  return (
    <div className="flex flex-col">
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <a href="/seller" className="text-sm font-semibold text-brand-700">← Seller dashboard</a>
        <h1 className="mt-2 text-3xl font-bold text-ink">🎬 My videos</h1>
        <p className="mt-2 max-w-3xl text-slate-600">
          Add your own YouTube, TikTok, Facebook or Snapchat videos and tag the products or services in them. Buyers watch them inside Marzeneb
          (your store's <a href={`/store/${store.slug}?tab=videos`} className="font-semibold text-brand-700 underline">Videos tab</a>,
          the <a href="/watch" className="font-semibold text-brand-700 underline">Watch</a> feed, the home page and your listing pages) and can buy with one tap.
        </p>
        {!ready && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">Run migration 0037 first (Supabase → SQL Editor).</p>}
        {actionData?.error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.error}</p>}
        {actionData?.ok && <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ {actionData.ok}</p>}

        <Form method="post" className="mt-6 space-y-4 rounded-2xl bg-white p-6 ring-1 ring-brand-100" key={actionData?.ok ?? "new"}>
          <input type="hidden" name="intent" value="add" />
          <h2 className="text-lg font-bold text-ink">Add a video</h2>
          <label className="block text-sm font-semibold text-ink">YouTube, TikTok, Facebook or Snapchat link
            <input name="link" required type="url" placeholder="https://www.tiktok.com/@yourshop/video/…" className={field} />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-ink">Title (YouTube/TikTok: leave empty to use the video's own title; Facebook/Snapchat: please type one)
              <input name="title" maxLength={150} className={field} />
            </label>
            <label className="block text-sm font-semibold text-ink">Short caption (optional)
              <input name="caption" maxLength={500} className={field} />
            </label>
          </div>
          <TagPicker listings={listings} selected={[]} />
          <p className="text-xs text-slate-500">
            Only add videos you made or have the right to use. The video must be public (and allow embedding) on YouTube/TikTok.
            Misleading videos are removed.
          </p>
          <button disabled={busy || listings.length === 0} className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-50">
            {busy ? "Adding…" : "Add video"}
          </button>
          {listings.length === 0 && <p className="text-sm text-slate-600">Add an active listing first — every video needs at least one tagged item.</p>}
        </Form>

        <div className="mt-10 flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-xl font-bold text-ink">My videos ({videos.length})</h2>
          <p className="text-sm text-slate-600">👁 {totals.views} views · ♥ {totals.likes} likes · 🛒 {totals.buys} buy clicks</p>
        </div>
        <ul className="mt-3 space-y-4">
          {videos.map((v) => (
            <li key={v.id} className="grid gap-4 rounded-2xl bg-white p-4 ring-1 ring-brand-100 sm:grid-cols-[9rem_1fr]">
              <a href={v.status === "active" ? `/watch/${v.id}` : undefined} className="block aspect-[3/4] overflow-hidden rounded-xl bg-brand-950">
                {v.thumb ? <img src={v.thumb} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-3xl text-white">▶</span>}
              </a>
              <div className="min-w-0 text-sm">
                <p className="font-semibold text-ink">{v.title}</p>
                <p className="mt-1 text-slate-600">
                  {PLATFORM_NAME[v.platform]} · 👁 {v.views} · ♥ {v.likes} · 🛒 {v.buy_clicks} buy clicks
                </p>
                {v.status === "removed" && <p className="mt-1 font-semibold text-red-700">Removed by Marzeneb: {v.removed_reason}</p>}
                {v.status === "processing" && <p className="mt-1 font-semibold text-amber-700">Uploading or processing in the Marzeneb app…</p>}
                {v.status === "failed" && <p className="mt-1 font-semibold text-red-700">Upload failed ({v.failure_reason ?? "unknown"}). Delete it and upload again from the app.</p>}
                <p className="mt-1 text-slate-600">Tagged: {v.tagged.map((id) => listings.find((l) => l.id === id)?.title ?? "(not active)").join(" · ")}</p>
                {(v.status === "processing" || v.status === "failed") && (
                  <Form method="post" className="mt-2">
                    <input type="hidden" name="intent" value="delete" />
                    <input type="hidden" name="id" value={v.id} />
                    <button className="font-semibold text-red-700 hover:underline">Delete</button>
                  </Form>
                )}
                {v.status === "active" && editing !== v.id && (
                  <div className="mt-2 flex gap-4">
                    <button type="button" onClick={() => setEditing(v.id)} className="font-semibold text-brand-700 hover:underline">Edit</button>
                    <Form method="post">
                      <input type="hidden" name="intent" value="delete" />
                      <input type="hidden" name="id" value={v.id} />
                      <button className="font-semibold text-red-700 hover:underline" onClick={(e) => !confirm("Delete this video from Marzeneb?") && e.preventDefault()}>Delete</button>
                    </Form>
                  </div>
                )}
                {editing === v.id && (
                  <Form method="post" className="mt-3 space-y-3" onSubmit={() => setEditing(null)}>
                    <input type="hidden" name="intent" value="update" />
                    <input type="hidden" name="id" value={v.id} />
                    <label className="block font-semibold">Title<input name="title" required maxLength={150} defaultValue={v.title} className={field} /></label>
                    <label className="block font-semibold">Caption<input name="caption" maxLength={500} defaultValue={v.caption ?? ""} className={field} /></label>
                    <TagPicker listings={listings} selected={v.tagged} />
                    <div className="flex gap-3">
                      <button className="rounded-full bg-brand-700 px-5 py-2 text-xs font-semibold text-white">Save</button>
                      <button type="button" onClick={() => setEditing(null)} className="text-xs font-semibold text-slate-600">Cancel</button>
                    </div>
                  </Form>
                )}
              </div>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
