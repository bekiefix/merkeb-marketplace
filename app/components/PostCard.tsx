// One post in the social feed: author, text, photos, shared product, like / comment / share / report.
import { useState } from "react";
import { useFetcher } from "react-router";
import { Avatar } from "./Avatar";
import { VerifiedBadge } from "./VerifiedBadge";
import { formatMoney, type CurrencyCode } from "../lib/money";
import { useLocale, useT, useTimeAgo, useTx } from "../i18n/useT";
import { REPORT_REASONS, type FeedPost } from "../modules/social/posts";

type Result = { ok: boolean; key?: string; liked?: boolean; likes?: number };

export function PostCard({ post, me, staff = false, linkToPost = true }: { post: FeedPost; me: string | null; staff?: boolean; linkToPost?: boolean }) {
  const t = useT();
  const tx = useTx();
  const locale = useLocale();
  const ago = useTimeAgo();
  const like = useFetcher<Result>();
  const del = useFetcher<Result>();
  const [menu, setMenu] = useState<"report" | "share" | null>(null);
  const isMine = me === post.author.id;
  const liked = like.data?.ok ? !!like.data.liked : post.liked;
  const likes = like.data?.ok ? like.data.likes ?? post.likes : post.likes;
  const profileHref = post.author.storeSlug ? `/store/${post.author.storeSlug}` : `/u/${post.author.id}`;
  const postHref = `/feed/${post.id}`;

  if (del.data?.ok) return <p role="status" className="rounded-2xl bg-white p-4 text-sm text-slate-600 ring-1 ring-brand-100">{t("feed.deleted")}</p>;

  return (
    <article className="rounded-2xl bg-white p-4 ring-1 ring-brand-100" aria-labelledby={`post-${post.id}-by`}>
      {post.hidden && (
        <p role="note" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {t("feed.hidden_note")}{post.hiddenReason ? ` ${t("feed.hidden_reason", { reason: post.hiddenReason })}` : ""}
        </p>
      )}
      <header className="flex items-center gap-3">
        <a href={profileHref} className="shrink-0"><Avatar name={post.author.name} url={post.author.avatarUrl} size={44} /></a>
        <div className="min-w-0 flex-1">
          <a id={`post-${post.id}-by`} href={profileHref} className="flex items-center gap-1 font-semibold text-ink hover:underline">
            <span className="truncate">{post.author.storeName ?? post.author.name}</span>
            {post.author.verified && <VerifiedBadge />}
          </a>
          <a href={postHref} className="text-xs text-slate-500 hover:underline">
            <time dateTime={post.createdAt}>{ago(post.createdAt)}</time>
          </a>
        </div>
        {(isMine || staff) && (
          <del.Form method="post" action="/api/posts" onSubmit={(e) => { if (!window.confirm(t("feed.delete_confirm"))) e.preventDefault(); }}>
            <input type="hidden" name="intent" value="delete" />
            <input type="hidden" name="id" value={post.id} />
            <button className="rounded-full px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-red-50 hover:text-red-700">{t("feed.delete")}</button>
          </del.Form>
        )}
      </header>

      {post.body && (
        linkToPost
          ? <a href={postHref} className="mt-3 block whitespace-pre-line break-words text-ink">{post.body}</a>
          : <p className="mt-3 whitespace-pre-line break-words text-ink">{post.body}</p>
      )}

      {post.photos.length > 0 && (
        <div className={`mt-3 grid gap-1 overflow-hidden rounded-xl ${post.photos.length > 1 ? "grid-cols-2" : ""}`}>
          {post.photos.map((url, i) => (
            <a key={url} href={url} target="_blank" rel="noopener noreferrer" className={post.photos.length === 3 && i === 0 ? "row-span-2" : ""}>
              <img src={url} alt={t("feed.photo_n", { n: i + 1 })} loading="lazy"
                className={`h-full w-full bg-cream object-cover ${post.photos.length === 1 ? "max-h-[32rem]" : "aspect-square"}`} />
            </a>
          ))}
        </div>
      )}

      {post.listing && (
        <a href={post.listing.href} className="mt-3 flex items-center gap-3 rounded-xl border border-brand-100 bg-cream p-2 hover:border-gold-300">
          {post.listing.thumbUrl
            ? <img src={post.listing.thumbUrl} alt="" loading="lazy" className="h-16 w-16 shrink-0 rounded-lg bg-white object-cover" />
            : <span aria-hidden="true" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-white text-2xl">🛍️</span>}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold text-ink">{post.listing.title}</span>
            <span className="block text-sm font-bold text-brand-800">{formatMoney({ amountMinor: post.listing.priceMinor, currency: post.listing.currency as CurrencyCode }, locale)}</span>
          </span>
          <span className="shrink-0 rounded-full bg-gold-400 px-3 py-1 text-xs font-bold text-ink">{t("feed.view_product")}</span>
        </a>
      )}

      <footer className="mt-3 flex flex-wrap items-center gap-1 border-t border-brand-50 pt-2 text-sm">
        {me && !post.hidden ? (
          <like.Form method="post" action="/api/posts">
            <input type="hidden" name="intent" value="like" />
            <input type="hidden" name="id" value={post.id} />
            <button aria-pressed={liked} className={`rounded-full px-3 py-1.5 font-semibold hover:bg-brand-50 ${liked ? "text-red-600" : "text-slate-600"}`}>
              {liked ? "❤️" : "🤍"} {t("feed.likes", { count: likes })}
            </button>
          </like.Form>
        ) : (
          <a href={me ? postHref : `/login?next=${encodeURIComponent(postHref)}`} className="rounded-full px-3 py-1.5 font-semibold text-slate-600 hover:bg-brand-50">🤍 {t("feed.likes", { count: likes })}</a>
        )}
        <a href={`${postHref}#comments`} className="rounded-full px-3 py-1.5 font-semibold text-slate-600 hover:bg-brand-50">💬 {t("feed.comments", { count: post.comments })}</a>
        <button type="button" onClick={() => share(post, t("feed.share_text"), () => setMenu("share"))} className="rounded-full px-3 py-1.5 font-semibold text-slate-600 hover:bg-brand-50">↗ {t("feed.share")}</button>
        {me && !isMine && !post.hidden && (
          <button type="button" onClick={() => setMenu(menu === "report" ? null : "report")} className="ms-auto rounded-full px-3 py-1.5 text-xs font-semibold text-slate-400 hover:text-red-700">🚩 {t("feed.report")}</button>
        )}
      </footer>
      {like.data && !like.data.ok && like.data.key && <p role="alert" className="mt-2 text-sm text-red-700">{tx(like.data.key)}</p>}
      {del.data && !del.data.ok && del.data.key && <p role="alert" className="mt-2 text-sm text-red-700">{tx(del.data.key)}</p>}
      {menu === "share" && <p role="status" className="mt-2 text-sm text-brand-800">{t("feed.link_copied")}</p>}
      {menu === "report" && <ReportPost id={post.id} onCancel={() => setMenu(null)} />}
    </article>
  );
}

/** Phone share sheet when there is one; otherwise copy the link. */
function share(post: FeedPost, text: string, onCopied: () => void) {
  const url = `${window.location.origin}/feed/${post.id}`;
  if (navigator.share) {
    navigator.share({ title: "Marzeneb", text, url }).catch(() => undefined);
  } else {
    navigator.clipboard?.writeText(url).then(onCopied, () => undefined);
  }
}

function ReportPost({ id, onCancel }: { id: string; onCancel: () => void }) {
  const t = useT();
  const tx = useTx();
  const f = useFetcher<Result>();
  if (f.data?.ok) return <p role="status" className="mt-2 text-sm text-brand-800">{t("feed.reported")}</p>;
  return (
    <f.Form method="post" action="/api/posts" className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-cream p-3 text-sm">
      <input type="hidden" name="intent" value="report" />
      <input type="hidden" name="id" value={id} />
      <label htmlFor={`report-${id}`} className="w-full font-semibold text-ink">{t("feed.report_why")}</label>
      <select id={`report-${id}`} name="reason" className="rounded-lg border border-brand-200 bg-white px-2 py-1">
        {REPORT_REASONS.map((r) => <option key={r} value={r}>{tx(`photo.reason_${r}`)}</option>)}
      </select>
      <button className="rounded-full bg-red-700 px-3 py-1 font-semibold text-white">{t("feed.report_send")}</button>
      <button type="button" onClick={onCancel} className="px-2 py-1 font-semibold text-slate-600">{t("photo.cancel")}</button>
      {f.data && !f.data.ok && f.data.key && <span role="alert" className="w-full text-red-700">{tx(f.data.key)}</span>}
    </f.Form>
  );
}
