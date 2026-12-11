import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useFetcher, useNavigate } from "react-router";
import type { VideoItem } from "../modules/videos/videos.server";
import type { ListingCard } from "../modules/catalog/listings.server";
import { compactCount, embedUrl, PLATFORM_NAME, unmuteMessage } from "../modules/videos/videos";
import { formatMoney } from "../lib/money";
import { useLocale, useT, useTx } from "../i18n/useT";
import { BoxIcon } from "./icons";
import { Avatar } from "./Avatar";
import { SocialIcons } from "./SocialLinks";
import { CommentsSheet, FollowAvatar, ShareSheet } from "./VideoSocial";
import { DEFAULT_WATCH, pick, type WatchLayout } from "../modules/design/design";

// ---------------------------------------------------------------------------
// Player: shows the picture first; YouTube/TikTok load only after a tap.
// ---------------------------------------------------------------------------
export function VideoPlayer({ video, playing, onPlay, muted = true, onUnmute, className = "" }: {
  video: VideoItem; playing: boolean; onPlay: () => void; muted?: boolean; onUnmute?: () => void; className?: string;
}) {
  const t = useT();
  const counted = useRef(false);
  const event = useFetcher();
  const frame = useRef<HTMLIFrameElement>(null);
  const [reload, setReload] = useState(0);
  // Count one view the first time this video plays (by itself or after a tap)
  useEffect(() => {
    if (playing && !counted.current) {
      counted.current = true;
      event.submit({ intent: "view", id: video.id }, { method: "post", action: "/api/videos" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);
  // Sound setting is fixed when the video starts, so the player doesn't reload mid-video
  const [startMuted, setStartMuted] = useState(muted);
  useEffect(() => {
    if (playing) setStartMuted(muted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  // Turn the sound on inside the player (YouTube and TikTok listen for this message).
  // Sent a few times because the players get ready a moment after loading.
  const sendUnmute = () => {
    const m = unmuteMessage(video.platform);
    if (!m) return;
    [0, 600, 1500, 3000].forEach((ms) => window.setTimeout(() => frame.current?.contentWindow?.postMessage(m.message, m.origin), ms));
  };
  useEffect(() => {
    if (!playing || muted) return;
    if (unmuteMessage(video.platform)) sendUnmute();
    else if (startMuted && (video.platform === "facebook" || video.platform === "upload")) { setStartMuted(false); setReload((n) => n + 1); } // Facebook and uploads: restart with sound
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [muted, playing]);

  return (
    <div className={`relative overflow-hidden bg-black ${video.vertical ? "aspect-[9/16]" : "aspect-video"} ${className}`}>
      {playing ? (
        <>
          <iframe
            key={reload}
            ref={frame}
            src={embedUrl(video.platform, video.ref, { muted: startMuted, host: video.streamHost, origin: typeof window !== "undefined" ? window.location.origin : undefined })}
            title={video.title}
            className="absolute inset-0 h-full w-full"
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={() => { if (!muted) sendUnmute(); }}
          />
          {muted && onUnmute && video.platform !== "snapchat" && (
            <button type="button" onClick={() => { onUnmute(); sendUnmute(); }}
              className="absolute start-3 top-3 z-10 flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1.5 text-sm font-semibold text-white shadow ring-1 ring-white/30 hover:bg-black/85">
              <span aria-hidden="true">🔇</span> {t("video.tap_sound")}
            </button>
          )}
        </>
      ) : (
        <button type="button" onClick={onPlay} aria-label={t("video.play", { title: video.title })} className="group absolute inset-0 h-full w-full">
          {video.thumbnail ? (
            <img src={video.thumbnail} alt="" loading="lazy" className="h-full w-full object-cover opacity-90 transition group-hover:opacity-100" />
          ) : (
            <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-brand-800 to-brand-950 px-6 text-center text-lg font-bold text-white">{video.title}</span>
          )}
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/60 text-3xl text-white ring-2 ring-white/80 transition group-hover:scale-110">▶</span>
          </span>
          <span className="absolute start-2 top-2 rounded bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">{PLATFORM_NAME[video.platform]}</span>
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Small tile for grids and rows (opens the Watch feed at this video)
// ---------------------------------------------------------------------------
export function VideoTile({ video, href }: { video: VideoItem; href: string }) {
  const t = useT();
  const locale = useLocale();
  return (
    <a href={href} className="group block overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200 hover:shadow-md">
      <span className="relative block aspect-[3/4] overflow-hidden bg-brand-950">
        {video.thumbnail ? (
          <img src={video.thumbnail} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />
        ) : (
          <span className="flex h-full items-center justify-center p-4 text-center text-sm font-bold text-white">{video.title}</span>
        )}
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/55 text-xl text-white ring-2 ring-white/70">▶</span>
        </span>
        <span className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-6 text-[11px] text-white">
          👁 {t("video.views", { count: compactCount(video.views, locale) })} · ♥ {compactCount(video.likes, locale)}
        </span>
      </span>
      <span className="block px-2.5 pt-2 text-sm font-semibold leading-snug text-ink line-clamp-2">{video.title}</span>
      <span className="block truncate px-2.5 pb-2.5 text-xs text-slate-500">
        {video.affiliate ? `${t("video.by_affiliate", { handle: video.affiliate.handle })} · ${video.store.name}` : video.store.name}
      </span>
    </a>
  );
}

/** "Video by @hana" on videos made by affiliate marketers (approved by the store). */
function AffiliateTag({ video, preview }: { video: VideoItem; preview?: boolean }) {
  const t = useT();
  if (!video.affiliate) return null;
  return (
    <a href={preview ? undefined : `/a/${video.affiliate.handle}`}
      className="mb-1 inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-xs font-semibold text-white hover:bg-white/25">
      🎥 {t("video.by_affiliate", { handle: video.affiliate.handle })}
    </a>
  );
}

/** Swipe row of video tiles (home page, listing page). */
export function VideoRow({ title, videos, hrefFor, seeAll }: { title: string; videos: VideoItem[]; hrefFor: (v: VideoItem) => string; seeAll?: string }) {
  const t = useT();
  if (videos.length === 0) return null;
  return (
    <section className="rounded-xl bg-white p-4 shadow-sm sm:p-5">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-lg font-bold text-ink sm:text-xl">🎬 {title}</h2>
        {seeAll && <a href={seeAll} className="text-sm font-semibold text-brand-700 hover:underline">{t("home.see_all")}</a>}
      </div>
      <ul className="mz-scroll mt-3 flex snap-x gap-3 overflow-x-auto pb-1">
        {videos.map((v) => (
          <li key={v.id} className="w-36 shrink-0 snap-start sm:w-44"><VideoTile video={v} href={hrefFor(v)} /></li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Tagged items under a video + the quick view panel
// ---------------------------------------------------------------------------
const cardInfo = (c: ListingCard) =>
  c.kind === "product"
    ? { title: c.product.title, img: c.product.imageUrl, price: c.product.price, service: false, href: c.product.href ?? "#" }
    : { title: c.service.title, img: c.service.seller.logoUrl ?? undefined, price: c.service.startingPrice, service: true, href: c.service.href ?? "#" };

const BUY_COLOR: Record<WatchLayout["buyColor"], string> = {
  gold: "bg-gold-400 text-ink", red: "bg-red-600 text-white", green: "bg-green-600 text-white",
  brand: "bg-brand-700 text-white", white: "bg-white text-ink ring-1 ring-slate-300",
};

export function TaggedItems({ video, dark = false, layout = DEFAULT_WATCH, preview = false }: { video: VideoItem; dark?: boolean; layout?: WatchLayout; preview?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState<string | null>(null);
  if (video.items.length === 0) return null;
  const custom = pick(layout.buyLabel, locale);
  const label = (service: boolean) => custom || (service ? t("video.order_now") : t("video.buy_now"));
  const btn = BUY_COLOR[layout.buyColor];
  const cards = layout.itemSize === "cards";
  return (
    <>
      <p className={`text-xs font-semibold uppercase tracking-wide ${dark ? "text-gold-300" : "text-gold-800"}`}>🛍️ {t("video.shop")}</p>
      <ul className="mz-scroll mt-1.5 flex gap-2 overflow-x-auto pb-1">
        {video.items.map(({ id, card }) => {
          const c = cardInfo(card);
          return (
            <li key={id} className={cards ? "w-40 shrink-0" : "w-64 shrink-0"}>
              <button type="button" onClick={() => !preview && setOpen(id)}
                className={`w-full rounded-xl bg-white p-1.5 text-start text-ink shadow ring-1 ring-black/5 hover:ring-gold-400 ${cards ? "block" : "flex items-center gap-2"}`}>
                <span className={`flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand-50 text-brand-300 ${cards ? "aspect-[4/3] w-full" : "h-12 w-12"}`}>
                  {c.img ? <img src={c.img} alt="" className="h-full w-full object-cover" /> : <BoxIcon className="h-6 w-6" />}
                </span>
                <span className={`min-w-0 flex-1 ${cards ? "mt-1 block" : ""}`}>
                  <span className={`block text-xs ${cards ? "line-clamp-2" : "truncate"}`}>{c.title}</span>
                  <span className="block truncate text-sm font-bold">{formatMoney(c.price, locale)}</span>
                </span>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${btn} ${cards ? "mt-1.5 block text-center" : ""}`}>{label(c.service)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {open && <QuickView listingId={open} videoId={video.id} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The parts under a video, in the order the Designer chose. */
export function VideoInfo({ video, layout, compact = false, preview = false }: { video: VideoItem; layout: WatchLayout; compact?: boolean; preview?: boolean }) {
  const parts = layout.order.filter((p) => !layout.hidden.includes(p));
  return (
    <div className="space-y-2">
      {parts.map((part) => {
        switch (part) {
          case "buy":
            return video.items.length ? <div key={part}><TaggedItems video={video} dark layout={layout} preview={preview} /></div> : null;
          case "social":
            return video.store.social.length ? <div key={part} className="-my-1"><SocialIcons links={video.store.social} dark /></div> : null;
          case "store":
            return (
              <a key={part} href={preview ? undefined : `/store/${video.store.slug}?tab=videos`} className="flex items-center gap-2 font-semibold hover:underline">
                <Avatar name={video.store.name} url={video.store.logoUrl} size={compact ? 28 : 36} />
                <span className="truncate">{video.store.name}</span>
                {video.store.verified && <span aria-label="Verified" className="text-gold-300">✔</span>}
              </a>
            );
          case "title":
            return (
              <div key={part}>
                {video.affiliate && <AffiliateTag video={video} preview={preview} />}
                <p className={`${compact ? "line-clamp-2 text-sm" : "text-lg"} font-bold leading-snug`}>{video.title}</p>
              </div>
            );
          case "caption":
            return video.caption ? <p key={part} className={`${compact ? "line-clamp-1" : "line-clamp-4"} text-sm text-white/80`}>{video.caption}</p> : null;
        }
      })}
    </div>
  );
}

export const OVERLAY: Record<WatchLayout["overlay"], string> = {
  light: "from-black/50 via-black/20",
  medium: "from-black/90 via-black/60",
  dark: "from-black via-black/85",
};

type Quick = { id: string; card: ListingCard; department: "physical" | "digital" | "service"; stock: number; description: string; signedIn: boolean; isOwner: boolean };

function QuickView({ listingId, videoId, onClose }: { listingId: string; videoId: string; onClose: () => void }) {
  const t = useT();
  const tx = useTx();
  const locale = useLocale();
  const navigate = useNavigate();
  const info = useFetcher<Quick>();
  const cart = useFetcher<{ ok: boolean; message: string }>();
  const event = useFetcher();
  const [qty, setQty] = useState(1);
  const goToCart = useRef(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    info.load(`/api/quick/${listingId}`);
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId]);
  useEffect(() => {
    if (cart.state === "idle" && cart.data?.ok && goToCart.current) navigate("/cart");
  }, [cart.state, cart.data, navigate]);

  const add = (buyNow: boolean) => {
    goToCart.current = buyNow;
    event.submit({ intent: "buy", id: videoId }, { method: "post", action: "/api/videos" });
    cart.submit({ intent: "add", listingId, quantity: String(qty) }, { method: "post", action: "/cart" });
  };
  const q = info.data;
  const c = q ? cardInfo(q.card) : null;
  const soldOut = q?.department === "physical" && q.stock <= 0;
  const here = typeof window !== "undefined" ? window.location.pathname + window.location.search : "/watch";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={c?.title ?? t("video.shop")}>
      <button type="button" tabIndex={-1} aria-label={t("video.close")} onClick={onClose} className="absolute inset-0 h-full w-full cursor-default bg-black/60" />
      <div className="relative max-h-[90dvh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 text-ink shadow-2xl sm:max-w-md sm:rounded-3xl">
        <button ref={closeRef} type="button" onClick={onClose} aria-label={t("video.close")} className="absolute end-3 top-3 rounded-full p-1.5 text-xl leading-none text-slate-500 hover:bg-slate-100">✕</button>
        {!q || !c ? (
          <p role="status" className="py-12 text-center text-sm text-slate-500">{t("mega.loading")}</p>
        ) : (
          <>
            <div className="flex gap-4 pe-8">
              <span className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-brand-50 text-brand-300">
                {c.img ? <img src={c.img} alt="" className="h-full w-full object-cover" /> : <BoxIcon className="h-10 w-10" />}
              </span>
              <div className="min-w-0">
                <p className="text-base font-bold leading-snug">{c.title}</p>
                <p className="mt-1 text-xl font-bold text-brand-800">{formatMoney(c.price, locale)}</p>
                {soldOut && <p className="mt-1 text-sm font-semibold text-red-700">{t("video.sold_out")}</p>}
              </div>
            </div>
            {q.description && <p className="mt-3 line-clamp-4 text-sm text-slate-600">{q.description}</p>}

            {q.isOwner ? (
              <p className="mt-4 rounded-xl bg-cream p-3 text-sm">{t("video.your_item")}</p>
            ) : !q.signedIn ? (
              <a href={`/login?redirectTo=${encodeURIComponent(here)}`} className="mt-5 block rounded-full bg-brand-700 py-3 text-center font-semibold text-white">{t("video.sign_in_buy")}</a>
            ) : (
              <div className="mt-5 space-y-3">
                {q.department === "physical" && !soldOut && (
                  <label className="flex items-center gap-2 text-sm">
                    {t("video.quantity")}
                    <select value={qty} onChange={(e) => setQty(Number(e.target.value))} className="rounded-full border border-brand-200 px-3 py-1.5">
                      {Array.from({ length: Math.min(10, q.stock) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                )}
                <div className="flex gap-2">
                  <button type="button" disabled={soldOut || cart.state !== "idle"} onClick={() => add(false)}
                    className="flex-1 rounded-full border-2 border-brand-700 py-2.5 text-sm font-semibold text-brand-800 hover:bg-brand-50 disabled:opacity-50">
                    {t("video.add_to_cart")}
                  </button>
                  <button type="button" disabled={soldOut || cart.state !== "idle"} onClick={() => add(true)}
                    className="flex-1 rounded-full bg-gold-400 py-2.5 text-sm font-bold hover:bg-gold-300 disabled:opacity-50">
                    {q.department === "service" ? t("video.order_now") : t("video.buy_now")}
                  </button>
                </div>
                {cart.data && (
                  <p role="status" className={`text-sm ${cart.data.ok ? "text-brand-700" : "text-red-700"}`}>
                    {cart.data.ok ? t("video.added") : tx(cart.data.message)}
                  </p>
                )}
              </div>
            )}
            <a href={c.href} className="mt-4 block text-center text-sm font-semibold text-brand-700 hover:underline">{t("video.details")}</a>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Like / share / report buttons
// ---------------------------------------------------------------------------
export function VideoActions({ video, signedIn, vertical = true, isOwner = false, openComments = false }: {
  video: VideoItem; signedIn: boolean; vertical?: boolean; isOwner?: boolean; openComments?: boolean;
}) {
  const t = useT();
  const tx = useTx();
  const locale = useLocale();
  const like = useFetcher<{ ok: boolean; liked?: boolean; likes?: number; key: string }>();
  const [sheet, setSheet] = useState<"comments" | "share" | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // From a notification link (?comments=1): open the comments on the visible copy of these buttons
  useEffect(() => {
    if (openComments && rootRef.current && rootRef.current.offsetParent !== null) setSheet("comments");
  }, [openComments]);
  const [comments, setComments] = useState(video.comments);
  const [shares, setShares] = useState(video.shares);
  const liked = like.data?.ok ? !!like.data.liked : video.liked;
  const likes = like.data?.ok ? like.data.likes ?? video.likes : video.likes;

  const btn = "flex flex-col items-center gap-0.5 text-xs font-semibold text-white drop-shadow";
  const circle = "flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-xl hover:bg-black/65 sm:h-11 sm:w-11";

  return (
    <div ref={rootRef} className={`flex ${vertical ? "flex-col gap-3" : "flex-row gap-4"} items-center`}>
      <FollowAvatar video={video} signedIn={signedIn} isOwner={isOwner} />
      {signedIn ? (
        <like.Form method="post" action="/api/videos">
          <input type="hidden" name="intent" value="like" />
          <input type="hidden" name="id" value={video.id} />
          <button className={btn} aria-pressed={liked} aria-label={liked ? t("video.unlike") : t("video.like")}>
            <span className={`${circle} ${liked ? "text-red-500" : ""}`}>{liked ? "♥" : "♡"}</span>
            {compactCount(likes, locale)}
          </button>
        </like.Form>
      ) : (
        <a href={`/login?redirectTo=/watch/${video.id}`} className={btn} title={t("video.sign_in_like")} aria-label={t("video.sign_in_like")}>
          <span className={circle}>♡</span>{compactCount(likes, locale)}
        </a>
      )}
      <button type="button" onClick={() => setSheet("comments")} className={btn} aria-haspopup="dialog" aria-label={t("comments.count", { count: comments })}>
        <span className={circle}>💬</span>{compactCount(comments, locale)}
      </button>
      <button type="button" onClick={() => setSheet("share")} className={btn} aria-haspopup="dialog" aria-label={t("video.share")}>
        <span className={circle}>↗</span>{shares > 0 ? compactCount(shares, locale) : t("video.share")}
      </button>
      <span className={btn} aria-label={t("video.views", { count: compactCount(video.views, locale) })}>
        <span className={circle}>👁</span>{compactCount(video.views, locale)}
      </span>
      {/* Pop-ups go straight into the page body, so the video overlay can't block typing or taps */}
      {sheet === "comments" && createPortal(<CommentsSheet video={video} signedIn={signedIn} onClose={() => setSheet(null)} onCount={setComments} />, document.body)}
      {sheet === "share" && createPortal(<ShareSheet video={video} canReport={signedIn && !isOwner} onClose={() => setSheet(null)} onShared={() => setShares((n) => n + 1)} />, document.body)}
    </div>
  );
}
