import { useEffect, useMemo, useRef, useState } from "react";
import { useFetcher } from "react-router";
import type { VideoItem } from "../modules/videos/videos.server";
import { compactCount } from "../modules/videos/videos";
import { qrSvg } from "../lib/qr";
import { useLocale, useT, useTx } from "../i18n/useT";
import { Avatar } from "./Avatar";
import { SocialIcon } from "./SocialLinks";

type FollowResult = { ok: boolean; following?: boolean; followers?: number; key?: string };

// ---------------------------------------------------------------------------
// Store picture with a "+" to follow (top of the Watch side buttons, like TikTok)
// ---------------------------------------------------------------------------
export function FollowAvatar({ video, signedIn, isOwner = false }: { video: VideoItem; signedIn: boolean; isOwner?: boolean }) {
  const t = useT();
  const f = useFetcher<FollowResult>();
  const following = f.data?.ok ? !!f.data.following : video.store.following;
  return (
    <div className="relative mb-2 flex flex-col items-center">
      <a href={`/store/${video.store.slug}`} aria-label={video.store.name} className="block rounded-full ring-2 ring-white">
        <Avatar name={video.store.name} url={video.store.logoUrl} size={44} />
      </a>
      {!isOwner && (signedIn ? (
        <f.Form method="post" action="/api/follow" className="absolute -bottom-2.5">
          <input type="hidden" name="store" value={video.store.id} />
          <button aria-pressed={following} aria-label={following ? t("follow.unfollow_name", { name: video.store.name }) : t("follow.follow_name", { name: video.store.name })}
            className={`flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold text-white shadow ${following ? "bg-brand-600" : "bg-red-600"}`}>
            {following ? "✓" : "+"}
          </button>
        </f.Form>
      ) : (
        <a href={`/login?redirectTo=/watch/${video.id}`} aria-label={t("follow.sign_in")}
          className="absolute -bottom-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white shadow">+</a>
      ))}
    </div>
  );
}

/** Follow button with the follower count (store page). */
export function FollowButton({ storeId, followers, following, signedIn, isOwner, loginHref }: {
  storeId: string; followers: number; following: boolean; signedIn: boolean; isOwner: boolean; loginHref: string;
}) {
  const t = useT();
  const locale = useLocale();
  const f = useFetcher<FollowResult>();
  const isOn = f.data?.ok ? !!f.data.following : following;
  const count = f.data?.ok ? f.data.followers ?? followers : followers;
  const label = <span className="text-sm text-slate-600"><strong className="text-ink">{compactCount(count, locale)}</strong> {t("follow.followers")}</span>;
  if (isOwner) return label;
  return (
    <div className="flex items-center gap-3">
      {signedIn ? (
        <f.Form method="post" action="/api/follow">
          <input type="hidden" name="store" value={storeId} />
          <button aria-pressed={isOn}
            className={`rounded-full px-5 py-2 text-sm font-semibold ${isOn ? "border border-slate-300 bg-white text-ink hover:bg-slate-50" : "bg-red-600 text-white hover:bg-red-700"}`}>
            {isOn ? `✓ ${t("follow.following")}` : `+ ${t("follow.follow")}`}
          </button>
        </f.Form>
      ) : (
        <a href={loginHref} className="rounded-full bg-red-600 px-5 py-2 text-sm font-semibold text-white hover:bg-red-700">+ {t("follow.follow")}</a>
      )}
      {label}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Comments (bottom sheet on phones, side panel on computers)
// ---------------------------------------------------------------------------
type Comment = {
  id: string; parent_id: string | null; body: string; likes: number; replies: number; pinned: boolean; created_at: string;
  author_id: string; author_name: string; author_avatar_url: string | null; is_store_owner: boolean; liked: boolean;
};
type CommentList = { comments: Comment[]; me: string | null; videoOwner: boolean; staff: boolean };

function ago(iso: string, locale: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  if (s < 60) return rtf.format(0, "second");
  if (s < 3600) return rtf.format(-Math.floor(s / 60), "minute");
  if (s < 86400) return rtf.format(-Math.floor(s / 3600), "hour");
  if (s < 86400 * 30) return rtf.format(-Math.floor(s / 86400), "day");
  return new Date(iso).toLocaleDateString(locale);
}

export function CommentsSheet({ video, signedIn, onClose, onCount }: { video: VideoItem; signedIn: boolean; onClose: () => void; onCount: (n: number) => void }) {
  const t = useT();
  const tx = useTx();
  const list = useFetcher<CommentList>();
  const send = useFetcher<{ ok: boolean; key?: string }>();
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [text, setText] = useState("");
  const [reload, setReload] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    list.load(`/api/comments?video=${video.id}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video.id, reload]);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    if (send.state === "idle" && send.data?.ok) {
      setText("");
      setReplyTo(null);
      setReload((n) => n + 1);
    }
  }, [send.state, send.data]);
  const data = list.data;
  const total = data ? data.comments.reduce((n, c) => n + 1 + Number(c.replies), 0) : video.comments;
  useEffect(() => { if (data) onCount(total); }, [data, total, onCount]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-stretch md:justify-end" role="dialog" aria-modal="true" aria-label={t("comments.title")}>
      <button type="button" tabIndex={-1} aria-label={t("video.close")} onClick={onClose} className="absolute inset-0 h-full w-full cursor-default bg-black/40" />
      <div className="relative flex h-[75dvh] w-full flex-col rounded-t-3xl bg-white text-ink shadow-2xl md:h-full md:w-[26rem] md:rounded-none">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <p className="font-bold">{t("comments.count", { count: total })}</p>
          <button ref={closeRef} type="button" onClick={onClose} aria-label={t("video.close")} className="rounded-full p-1.5 text-xl leading-none text-slate-500 hover:bg-slate-100">✕</button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {!data ? (
            <p role="status" className="py-10 text-center text-sm text-slate-500">{t("mega.loading")}</p>
          ) : data.comments.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">{t("comments.none")}</p>
          ) : (
            <ul className="space-y-5">
              {data.comments.map((c) => (
                <CommentItem key={c.id} c={c} video={video} ctx={data} signedIn={signedIn}
                  onReply={(x) => { setReplyTo(x); inputRef.current?.focus(); }} onChanged={() => setReload((n) => n + 1)} />
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-slate-100 px-3 py-2.5">
          {signedIn ? (
            <send.Form method="post" action="/api/comments" className="space-y-1.5">
              <input type="hidden" name="intent" value="add" />
              <input type="hidden" name="video" value={video.id} />
              {replyTo && <input type="hidden" name="parent" value={replyTo.id} />}
              {replyTo && (
                <p className="flex items-center justify-between rounded-lg bg-slate-100 px-3 py-1 text-xs text-slate-600">
                  {t("comments.replying_to", { name: replyTo.author_name })}
                  <button type="button" onClick={() => setReplyTo(null)} aria-label={t("photo.cancel")} className="px-1 font-bold">✕</button>
                </p>
              )}
              <div className="flex items-end gap-2">
                <label htmlFor={`cm-${video.id}`} className="sr-only">{t("comments.add")}</label>
                <textarea ref={inputRef} id={`cm-${video.id}`} name="body" required maxLength={500} rows={1} value={text}
                  onChange={(e) => setText(e.target.value)} placeholder={t("comments.add")}
                  className="max-h-28 min-h-10 flex-1 resize-none rounded-2xl border border-slate-300 bg-slate-50 px-4 py-2 text-sm focus:border-brand-500 focus:outline-none" />
                <button disabled={!text.trim() || send.state !== "idle"} aria-label={t("comments.send")}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-600 text-lg text-white disabled:opacity-40">↑</button>
              </div>
              {send.data && !send.data.ok && <p className="text-xs text-red-700" role="alert">{tx(send.data.key ?? "video.error")}</p>}
            </send.Form>
          ) : (
            <a href={`/login?redirectTo=/watch/${video.id}`} className="block rounded-full bg-brand-700 py-2.5 text-center text-sm font-semibold text-white">{t("comments.sign_in")}</a>
          )}
        </div>
      </div>
    </div>
  );
}

function CommentItem({ c, video, ctx, signedIn, onReply, onChanged, isReply = false }: {
  c: Comment; video: VideoItem; ctx: CommentList; signedIn: boolean; onReply: (c: Comment) => void; onChanged: () => void; isReply?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const like = useFetcher<{ ok: boolean; liked?: boolean; likes?: number }>();
  const act = useFetcher<{ ok: boolean }>();
  const replies = useFetcher<CommentList>();
  const [showReplies, setShowReplies] = useState(false);
  const liked = like.data?.ok ? !!like.data.liked : c.liked;
  const likes = like.data?.ok ? like.data.likes ?? c.likes : c.likes;
  const canDelete = ctx.me === c.author_id || ctx.videoOwner || ctx.staff;

  useEffect(() => {
    if (act.state === "idle" && act.data?.ok) onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [act.state, act.data]);
  const openReplies = () => {
    setShowReplies(true);
    replies.load(`/api/comments?video=${video.id}&parent=${c.id}`);
  };
  const small = "text-xs font-semibold text-slate-500 hover:text-ink";

  return (
    <li className="flex gap-3">
      <Avatar name={c.author_name} url={c.author_avatar_url} size={isReply ? 28 : 36} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          <span className="font-semibold text-slate-700">{c.author_name}</span>
          {c.is_store_owner && <span className="rounded bg-red-100 px-1.5 py-px text-[10px] font-bold text-red-700">{t("comments.creator")}</span>}
          {c.pinned && <span className="text-[11px] font-semibold text-gold-700">📌 {t("comments.pinned")}</span>}
        </p>
        <p className="mt-0.5 whitespace-pre-line break-words text-sm text-ink">{c.body}</p>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <span className="text-xs text-slate-400">{ago(c.created_at, locale)}</span>
          {signedIn && <button type="button" onClick={() => onReply(c)} className={small}>{t("comments.reply")}</button>}
          {!isReply && ctx.videoOwner && (
            <act.Form method="post" action="/api/comments">
              <input type="hidden" name="intent" value={c.pinned ? "unpin" : "pin"} />
              <input type="hidden" name="id" value={c.id} />
              <button className={small}>{c.pinned ? t("comments.unpin") : t("comments.pin")}</button>
            </act.Form>
          )}
          {canDelete && (
            <act.Form method="post" action="/api/comments" onSubmit={(e) => !confirm(t("comments.delete_confirm")) && e.preventDefault()}>
              <input type="hidden" name="intent" value="delete" />
              <input type="hidden" name="id" value={c.id} />
              <button className={`${small} hover:text-red-700`}>{t("comments.delete")}</button>
            </act.Form>
          )}
        </div>
        {!isReply && c.replies > 0 && !showReplies && (
          <button type="button" onClick={openReplies} className="mt-2 text-xs font-semibold text-slate-500 hover:text-ink">
            — {t("comments.view_replies", { count: c.replies })}
          </button>
        )}
        {showReplies && (
          <ul className="mt-3 space-y-3">
            {!replies.data && <li className="text-xs text-slate-400">{t("mega.loading")}</li>}
            {replies.data?.comments.map((r) => (
              <CommentItem key={r.id} c={r} video={video} ctx={ctx} signedIn={signedIn} onReply={() => onReply(c)} onChanged={onChanged} isReply />
            ))}
          </ul>
        )}
      </div>
      {/* Heart on the right, like TikTok */}
      <div className="flex shrink-0 flex-col items-center pt-3">
        {signedIn ? (
          <like.Form method="post" action="/api/comments">
            <input type="hidden" name="intent" value="like" />
            <input type="hidden" name="id" value={c.id} />
            <button aria-pressed={liked} aria-label={liked ? t("video.unlike") : t("video.like")} className={`text-lg leading-none ${liked ? "text-red-600" : "text-slate-400 hover:text-slate-600"}`}>
              {liked ? "♥" : "♡"}
            </button>
          </like.Form>
        ) : (
          <span aria-hidden="true" className="text-lg leading-none text-slate-300">♡</span>
        )}
        <span className="text-[11px] text-slate-500">{likes > 0 ? compactCount(likes, locale) : ""}</span>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Share pop-up: Telegram, WhatsApp, Facebook, X, copy link, phone share, QR
// ---------------------------------------------------------------------------
export function ShareSheet({ video, canReport, onClose, onShared }: { video: VideoItem; canReport: boolean; onClose: () => void; onShared: () => void }) {
  const t = useT();
  const tx = useTx();
  const report = useFetcher<{ ok: boolean; key: string }>();
  const [reporting, setReporting] = useState(false);
  const event = useFetcher();
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const url = typeof window !== "undefined" ? `${window.location.origin}/watch/${video.id}` : `/watch/${video.id}`;
  const first = video.items[0]?.card;
  const itemName = first ? (first.kind === "product" ? first.product.title : first.service.title) : "";
  const text = itemName ? `${video.title} — ${itemName} · ${video.store.name} on Marzeneb` : `${video.title} · ${video.store.name} on Marzeneb`;
  const svg = useMemo(() => (qr ? qrSvg(url, 220) : ""), [qr, url]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const counted = useRef(false);
  const count = () => {
    if (counted.current) return;
    counted.current = true;
    event.submit({ intent: "share", id: video.id }, { method: "post", action: "/api/videos" });
    onShared();
  };
  const e = encodeURIComponent;
  const targets = [
    { id: "telegram" as const, name: "Telegram", href: `https://t.me/share/url?url=${e(url)}&text=${e(text)}` },
    { id: "whatsapp" as const, name: "WhatsApp", href: `https://wa.me/?text=${e(`${text} ${url}`)}` },
    { id: "facebook" as const, name: "Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${e(url)}` },
    { id: "x" as const, name: "X", href: `https://x.com/intent/post?url=${e(url)}&text=${e(text)}` },
  ];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      count();
    } catch { /* blocked */ }
  };
  const more = async () => {
    if (!navigator.share) return copy();
    try {
      await navigator.share({ title: video.title, text, url });
      count();
    } catch { /* closed */ }
  };
  const tile = "flex w-16 flex-col items-center gap-1.5 text-[11px] font-medium text-slate-700";
  const round = "flex h-12 w-12 items-center justify-center rounded-full";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={t("share.title")}>
      <button type="button" tabIndex={-1} aria-label={t("video.close")} onClick={onClose} className="absolute inset-0 h-full w-full cursor-default bg-black/50" />
      <div className="relative w-full rounded-t-3xl bg-white p-5 text-ink shadow-2xl sm:max-w-md sm:rounded-3xl">
        <div className="flex items-center justify-between">
          <p className="font-bold">{t("share.title")}</p>
          <button ref={closeRef} type="button" onClick={onClose} aria-label={t("video.close")} className="rounded-full p-1.5 text-xl leading-none text-slate-500 hover:bg-slate-100">✕</button>
        </div>
        <p className="mt-1 line-clamp-2 text-sm text-slate-600">{text}</p>
        {qr ? (
          <div className="mt-4 text-center">
            <div className="mx-auto w-56" role="img" aria-label={url} dangerouslySetInnerHTML={{ __html: svg }} />
            <button type="button" onClick={() => setQr(false)} className="mt-3 text-sm font-semibold text-brand-700">← {t("share.back")}</button>
          </div>
        ) : (
          <ul className="mt-4 grid grid-cols-4 justify-items-center gap-y-4">
            {targets.map((x) => (
              <li key={x.id}>
                <a href={x.href} target="_blank" rel="noopener noreferrer" onClick={count} className={tile}>
                  <SocialIcon network={x.id} className={round} logoClass="h-6 w-6" />
                  {x.name}
                </a>
              </li>
            ))}
            <li>
              <button type="button" onClick={copy} className={tile}>
                <span className={`${round} bg-slate-100 text-xl`}>🔗</span>{copied ? t("social.copied") : t("share.copy")}
              </button>
            </li>
            <li>
              <button type="button" onClick={more} className={tile}>
                <span className={`${round} bg-slate-100 text-xl`}>⋯</span>{t("share.more")}
              </button>
            </li>
            <li>
              <button type="button" onClick={() => { setQr(true); count(); }} className={tile}>
                <span className={`${round} bg-slate-100 text-xl`}>▦</span>{t("social.qr")}
              </button>
            </li>
          </ul>
        )}
        {canReport && (
          <div className="mt-5 border-t border-slate-100 pt-3 text-sm">
            {report.data?.ok ? (
              <p role="status" className="text-brand-800">{tx(report.data.key)}</p>
            ) : reporting ? (
              <report.Form method="post" action="/api/videos" className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="intent" value="report" />
                <input type="hidden" name="id" value={video.id} />
                <label className="sr-only" htmlFor={`vr-${video.id}`}>{t("video.report")}</label>
                <select id={`vr-${video.id}`} name="reason" className="rounded-lg border border-slate-300 px-2 py-1.5">
                  {(["scam", "spam", "abuse", "prohibited_item", "other"] as const).map((r) => <option key={r} value={r}>{tx(`photo.reason_${r}`)}</option>)}
                </select>
                <button className="rounded-full bg-red-700 px-4 py-1.5 font-semibold text-white">{t("photo.report_send")}</button>
                <button type="button" onClick={() => setReporting(false)} className="font-semibold text-slate-600">{t("photo.cancel")}</button>
              </report.Form>
            ) : (
              <button type="button" onClick={() => setReporting(true)} className="font-semibold text-slate-500 hover:text-red-700">🚩 {t("video.report")}</button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
