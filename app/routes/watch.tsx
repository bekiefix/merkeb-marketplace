import { useCallback, useEffect, useRef, useState } from "react";
import { data, useFetcher } from "react-router";
import type { Route } from "./+types/watch";
import { SiteHeader } from "../components/SiteHeader";
import { OVERLAY, VideoActions, VideoInfo, VideoPlayer } from "../components/Videos";
import { useDesign } from "../modules/design/useDesign";
import { getHeaderUser } from "../modules/auth/session.server";
import { getVideos, type VideoItem } from "../modules/videos/videos.server";
import { seoMeta, siteUrlFrom } from "../modules/seo/seo";
import { useT } from "../i18n/useT";
import { rememberAffiliate } from "../lib/affiliate-visit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function meta({ loaderData, matches }: Route.MetaArgs) {
  const first = loaderData?.first;
  const siteUrl = siteUrlFrom(matches);
  return seoMeta({
    siteUrl,
    path: first ? `/watch/${first.id}` : "/watch",
    title: first ? `${first.title} — ${first.store.name} | Marzeneb` : "Watch and shop — Marzeneb",
    description: first?.caption ?? "Short videos from Marzeneb stores. Watch, then buy what you see — without leaving the page.",
    image: first?.thumbnail ?? null,
  });
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { supabase, headers, headerUser, user } = await getHeaderUser(request);
  const url = new URL(request.url);
  const store = url.searchParams.get("store");
  const listing = url.searchParams.get("listing");
  const by = url.searchParams.get("by"); // an affiliate's videos (/a/handle → Watch all)
  const context = {
    storeSlug: store && /^[a-z0-9-]{1,60}$/.test(store) ? store : undefined,
    listingId: listing && UUID.test(listing) ? listing : undefined,
    affiliate: by && /^[a-z0-9_]{3,30}$/.test(by) ? by : undefined,
    newest: !!store || !!by, // a store's or creator's own videos: newest first
  };
  const id = params.id && UUID.test(params.id) ? params.id : undefined;
  if (params.id && !id) throw new Response("Video not found", { status: 404, headers });
  const [one, rest, mine] = await Promise.all([
    id ? getVideos(supabase, { only: id, userId: user?.id }) : Promise.resolve([]),
    getVideos(supabase, { ...context, limit: 8, userId: user?.id }),
    user ? supabase.from("stores").select("slug").eq("owner_id", user.id).maybeSingle().then((r) => (r.data?.slug as string | undefined) ?? null) : Promise.resolve(null),
  ]);
  if (id && one.length === 0) throw new Response("Video not found", { status: 404, headers });
  const videos = [...one, ...rest.filter((v) => v.id !== id)];
  const qs = new URLSearchParams();
  if (context.storeSlug) qs.set("store", context.storeSlug);
  if (context.listingId) qs.set("listing", context.listingId);
  if (context.affiliate) qs.set("by", context.affiliate);
  if (context.newest) qs.set("sort", "new");
  return data(
    { headerUser, videos, myStore: mine, openComments: !!id && url.searchParams.get("comments") === "1", first: one[0] ?? null, more: qs.toString(), loaded: rest.length, storeName: context.storeSlug ? rest[0]?.store.name ?? null : null },
    { headers },
  );
}

export default function Watch({ loaderData }: Route.ComponentProps) {
  const { headerUser, more, storeName, myStore, openComments } = loaderData;
  const t = useT();
  const [videos, setVideos] = useState<VideoItem[]>(loaderData.videos);
  const [skip, setSkip] = useState(loaderData.loaded);
  const [ended, setEnded] = useState(loaderData.loaded < 8);
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState<string | null>(loaderData.videos[0]?.id ?? null);
  const feedRef = useRef<HTMLDivElement>(null);
  const loader = useFetcher<{ videos: VideoItem[] }>();
  const layout = useDesign().watch; // order and look chosen by the Designer

  // Add the next videos when they arrive (skip any already shown)
  useEffect(() => {
    if (!loader.data) return;
    const got = loader.data.videos;
    setVideos((old) => [...old, ...got.filter((v) => !old.some((o) => o.id === v.id))]);
    setSkip((s) => s + got.length);
    if (got.length < 8) setEnded(true);
  }, [loader.data]);

  // Which video is on screen
  useEffect(() => {
    const root = feedRef.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setActive(Number((e.target as HTMLElement).dataset.index))),
      { root, threshold: 0.6 },
    );
    root.querySelectorAll("[data-index]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [videos.length]);

  // The video on screen plays by itself (and loops); the one you scrolled away from stops.
  // After the first tap anywhere, the next videos may start with sound.
  const [muted, setMuted] = useState(true);
  useEffect(() => {
    // Browsers count a click, a finished tap or a key press as "the visitor allowed sound"
    const unlock = () => setMuted(false);
    const events = ["click", "touchend", "keydown"] as const;
    events.forEach((e) => window.addEventListener(e, unlock, { once: true, capture: true }));
    return () => events.forEach((e) => window.removeEventListener(e, unlock, { capture: true }));
  }, []);

  // Play the video on screen; load more near the end
  useEffect(() => {
    setPlaying(videos[active]?.id ?? null);
    // Watching an affiliate's video: if the buyer orders a product from it soon, the affiliate earns commission
    const shown = videos[active];
    if (shown?.affiliate) rememberAffiliate(shown.affiliate.handle, shown.id);
    if (!ended && loader.state === "idle" && active >= videos.length - 3) {
      loader.load(`/api/videos?skip=${skip}${more ? `&${more}` : ""}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const go = useCallback((by: number) => {
    const el = feedRef.current?.querySelector<HTMLElement>(`[data-index="${active + by}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [active]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, select, textarea, [role=dialog]")) return;
      if (e.key === "ArrowDown" || e.key === "PageDown") { e.preventDefault(); go(1); }
      if (e.key === "ArrowUp" || e.key === "PageUp") { e.preventDefault(); go(-1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-black">
      <SiteHeader user={headerUser} />
      <h1 className="sr-only">{storeName ? `${t("video.tab_videos")} — ${storeName}` : t("video.watch_title")}</h1>

      {videos.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-white">
          <p className="text-2xl font-bold">🎬 {t("video.watch_title")}</p>
          <p className="max-w-md text-brand-100">{t("video.none")}</p>
          <a href="/" className="mt-2 rounded-full bg-gold-400 px-6 py-2.5 font-semibold text-ink">{t("browse.back")}</a>
        </div>
      ) : (
        <div className="relative min-h-0 flex-1">
          <div ref={feedRef} className="mz-scroll h-full snap-y snap-mandatory overflow-y-auto">
            {videos.map((v, i) => (
              <section key={v.id} data-index={i} aria-label={v.title} className="relative flex h-full snap-start snap-always items-center justify-center gap-6 px-0 py-0 md:px-6 md:py-4">
                {/* The video */}
                <div className={`relative flex h-full items-center justify-center ${v.vertical ? "w-full md:w-auto" : "w-full md:max-w-3xl md:flex-1"}`}>
                  <VideoPlayer video={v} playing={playing === v.id} muted={muted} onUnmute={() => setMuted(false)} onPlay={() => setPlaying(v.id)}
                    className={v.vertical ? "h-full max-h-full w-auto max-w-full md:rounded-2xl" : "w-full md:rounded-2xl"} />

                  {/* Phones: actions on the right (or in the info), info at the bottom over the video */}
                  {layout.actions === "side" && <div className="absolute end-2 top-[15%] md:hidden"><VideoActions video={v} signedIn={!!headerUser} isOwner={v.store.slug === myStore} openComments={openComments && i === 0} /></div>}
                  <div className={`pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t ${OVERLAY[layout.overlay]} to-transparent px-3 pb-3 pt-10 text-white md:hidden [&_a]:pointer-events-auto [&_button]:pointer-events-auto`}>
                    <VideoInfo video={v} layout={layout} compact />
                    {layout.actions === "bottom" && <div className="mt-2"><VideoActions video={v} signedIn={!!headerUser} vertical={false} isOwner={v.store.slug === myStore} openComments={openComments && i === 0} /></div>}
                  </div>
                </div>

                {/* Computers: info and shop panel beside the video */}
                <aside className="hidden h-full w-80 shrink-0 flex-col justify-end gap-4 pb-4 text-white md:flex">
                  <VideoInfo video={v} layout={layout} />
                  {layout.actions !== "hidden" && <VideoActions video={v} signedIn={!!headerUser} vertical={false} isOwner={v.store.slug === myStore} openComments={openComments && i === 0} />}
                </aside>
              </section>
            ))}
            <div className="flex h-24 snap-end items-center justify-center text-sm text-brand-100" role="status">
              {ended ? t("video.end") : t("video.loading")}
            </div>
          </div>

          {/* Up / down buttons for computers */}
          <div className="absolute end-4 top-1/2 hidden -translate-y-1/2 flex-col gap-3 lg:flex">
            <button type="button" onClick={() => go(-1)} disabled={active === 0} aria-label={t("video.prev")} className="h-11 w-11 rounded-full bg-white/15 text-xl text-white hover:bg-white/30 disabled:opacity-30">↑</button>
            <button type="button" onClick={() => go(1)} disabled={active >= videos.length - 1} aria-label={t("video.next")} className="h-11 w-11 rounded-full bg-white/15 text-xl text-white hover:bg-white/30 disabled:opacity-30">↓</button>
          </div>
        </div>
      )}
    </div>
  );
}
