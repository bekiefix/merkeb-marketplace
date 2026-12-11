// One post with its comments: /feed/:id (the link people share).
import { useEffect, useRef } from "react";
import { data, useFetcher } from "react-router";
import type { Route } from "./+types/feed.post";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { PostCard } from "../components/PostCard";
import { Avatar } from "../components/Avatar";
import { getHeaderUser } from "../modules/auth/session.server";
import { getComments, getFeed } from "../modules/social/posts.server";
import { COMMENT_MAX_CHARS, UUID_RE, type PostComment } from "../modules/social/posts";
import { seoMeta, siteUrlFrom } from "../modules/seo/seo";
import { useT, useTimeAgo, useTx } from "../i18n/useT";

export function meta({ loaderData, matches }: Route.MetaArgs) {
  const post = loaderData?.post;
  if (!post) return [{ title: "Post not found — Marzeneb" }, { name: "robots", content: "noindex" }];
  const who = post.author.storeName ?? post.author.name;
  return seoMeta({
    siteUrl: siteUrlFrom(matches),
    path: `/feed/${post.id}`,
    title: `${who} on Marzeneb`,
    description: post.body || post.listing?.title || `${who} shared a post on Marzeneb`,
    image: post.photos[0] ?? post.listing?.thumbUrl ?? null,
    noindex: true, // people's posts stay out of search engines; link previews still work
  });
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { supabase, headers, headerUser, user } = await getHeaderUser(request);
  if (!UUID_RE.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const [{ posts }, comments] = await Promise.all([getFeed(supabase, { id: params.id }), getComments(supabase, params.id)]);
  const post = posts[0];
  if (!post) throw new Response("Not found", { status: 404, headers });
  return data(
    { headerUser, me: user?.id ?? null, staff: (headerUser?.areas?.staff ?? []).some((r) => r === "admin" || r === "moderator"), post, comments },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export default function FeedPost({ loaderData }: Route.ComponentProps) {
  const { headerUser, me, staff, post, comments } = loaderData;
  const t = useT();
  return (
    <div className="flex min-h-screen flex-col bg-cream">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-2xl flex-1 px-3 py-6 sm:px-4">
        <a href="/feed" className="text-sm font-semibold text-brand-700 hover:underline"><span className="rtl:rotate-180 inline-block">←</span> {t("feed.title")}</a>
        <div className="mt-3"><PostCard post={post} me={me} staff={staff} linkToPost={false} /></div>
        <section id="comments" aria-labelledby="comments-title" className="mt-4 rounded-2xl bg-white p-4 ring-1 ring-brand-100">
          <h2 id="comments-title" className="font-bold text-ink">{t("feed.comments", { count: comments.length })}</h2>
          <ul className="mt-3 space-y-3">
            {comments.length === 0 && <li className="text-sm text-slate-500">{t("comments.none")}</li>}
            {comments.map((c) => <CommentRow key={c.id} c={c} canDelete={!!me && (me === c.author.id || me === post.author.id || staff)} />)}
          </ul>
          {!post.hidden && (me && !headerUser?.suspended ? <CommentForm postId={post.id} /> : !me && (
            <a href={`/login?next=${encodeURIComponent(`/feed/${post.id}`)}`} className="mt-4 block font-semibold text-brand-700 hover:underline">{t("comments.sign_in")}</a>
          ))}
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

function CommentRow({ c, canDelete }: { c: PostComment; canDelete: boolean }) {
  const t = useT();
  const ago = useTimeAgo();
  const del = useFetcher<{ ok: boolean }>();
  if (del.data?.ok) return null;
  return (
    <li className="flex gap-3">
      <a href={`/u/${c.author.id}`} className="shrink-0"><Avatar name={c.author.name} url={c.author.avatarUrl} size={32} /></a>
      <div className="min-w-0 flex-1 rounded-xl bg-cream px-3 py-2">
        <p className="text-xs text-slate-500"><a href={`/u/${c.author.id}`} className="font-semibold text-ink hover:underline">{c.author.name}</a> · <time dateTime={c.createdAt}>{ago(c.createdAt)}</time></p>
        <p className="whitespace-pre-line break-words text-sm text-ink">{c.body}</p>
      </div>
      {canDelete && (
        <del.Form method="post" action="/api/posts">
          <input type="hidden" name="intent" value="delete_comment" />
          <input type="hidden" name="id" value={c.id} />
          <button className="text-xs font-semibold text-slate-400 hover:text-red-700">{t("comments.delete")}</button>
        </del.Form>
      )}
    </li>
  );
}

function CommentForm({ postId }: { postId: string }) {
  const t = useT();
  const tx = useTx();
  const f = useFetcher<{ ok: boolean; key?: string }>();
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (f.state === "idle" && f.data?.ok) ref.current?.reset();
  }, [f.state, f.data]);
  return (
    <f.Form ref={ref} method="post" action="/api/posts" className="mt-4 flex flex-wrap gap-2">
      <input type="hidden" name="intent" value="comment" />
      <input type="hidden" name="id" value={postId} />
      <label htmlFor="comment-body" className="sr-only">{t("comments.add")}</label>
      <input id="comment-body" name="body" required maxLength={COMMENT_MAX_CHARS} placeholder={t("comments.add")} autoComplete="off"
        className="min-w-0 flex-1 rounded-full border border-brand-200 px-4 py-2 text-sm" />
      <button disabled={f.state !== "idle"} className="rounded-full bg-brand-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{t("comments.send")}</button>
      {f.data && !f.data.ok && f.data.key && <p role="alert" className="w-full text-sm text-red-700">{tx(f.data.key)}</p>}
    </f.Form>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Post not found</h1>
      <a href="/feed" className="mt-6 font-semibold text-brand-700">← Feed</a>
    </div>
  );
}
