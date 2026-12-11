// One post from the Marzeneb app's social feed (/post/:id): what a shared link
// and a "new comment" notification open on the website. Read-only: liking,
// commenting and following happen in the app (migration 0048 holds the rules).
import { data } from "react-router";
import type { Route } from "./+types/post";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { Avatar } from "../components/Avatar";
import { VerifiedBadge } from "../components/VerifiedBadge";
import { getHeaderUser } from "../modules/auth/session.server";
import { profileImageUrl } from "../modules/profiles/photos.server";
import { getSupabaseConfig } from "../lib/supabase.server";
import { PLATFORM_NAME, type Platform } from "../modules/videos/videos";
import { formatDate } from "../lib/format";
import { useLocale, useT } from "../i18n/useT";

const POST_BUCKET = "post-images";

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData?.post) return [{ title: "Marzeneb" }, { name: "robots", content: "noindex" }];
  const p = loaderData.post;
  return [
    { title: `${p.name} — Marzeneb` },
    { name: "description", content: p.caption.slice(0, 160) || `${p.name} on Marzeneb` },
    { property: "og:title", content: `${p.name} — Marzeneb` },
    { property: "og:description", content: p.caption.slice(0, 200) },
    ...(p.images[0] ? [{ property: "og:image", content: p.images[0] }] : []),
    // Posts are people's content: keep them out of search engines
    { name: "robots", content: "noindex, follow" },
  ];
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { headerUser, supabase, headers } = await getHeaderUser(request);
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const { data: rows } = await supabase.rpc("feed_posts", { feed_mode: "one", target: params.id, how_many: 1 });
  const r = (rows as Record<string, unknown>[] | null)?.[0];
  if (!r) {
    // Not public (removed by moderators, deleted, or the database has no feed yet)
    return data({ headerUser, post: null }, { status: 404, headers });
  }
  const listingIds = (r.listing_ids as string[] | null) ?? [];
  const { data: listings } = listingIds.length
    ? await supabase.from("listings").select("id, title, slug, stores!inner(slug)").in("id", listingIds).eq("status", "active")
    : { data: [] };
  const base = getSupabaseConfig().url;
  return data(
    {
      headerUser,
      post: {
        id: r.id as string,
        name: ((r.store_name as string | null) ?? (r.author_name as string)) || "Marzeneb",
        avatarUrl: profileImageUrl((r.store_logo as string | null) ?? (r.author_avatar as string | null)),
        href: r.store_slug ? `/store/${r.store_slug as string}` : `/u/${r.author_id as string}`,
        verified: !!r.store_verified,
        caption: (r.caption as string) ?? "",
        images: ((r.image_paths as string[] | null) ?? []).map((p) => `${base}/storage/v1/object/public/${POST_BUCKET}/${p}`),
        video: r.video_platform ? { platform: r.video_platform as Platform, ref: r.video_ref as string } : null,
        products: ((listings ?? []) as unknown as { id: string; title: string; slug: string; stores: { slug: string } }[]).map((l) => ({
          id: l.id,
          title: l.title,
          href: `/store/${l.stores.slug}/${l.slug}`,
        })),
        likes: Number(r.like_count) || 0,
        comments: Number(r.comment_count) || 0,
        createdAt: r.created_at as string,
        edited: !!r.edited_at,
      },
    },
    { headers },
  );
}

function watchUrl(platform: Platform, ref: string) {
  switch (platform) {
    case "youtube":
      return `https://www.youtube.com/watch?v=${ref}`;
    case "tiktok":
      return `https://www.tiktok.com/video/${ref}`;
    case "facebook":
      return `https://www.facebook.com/watch/?v=${ref}`;
    case "snapchat":
      return `https://www.snapchat.com/spotlight/${ref}`;
  }
}

export default function PostPage({ loaderData }: Route.ComponentProps) {
  const { headerUser, post } = loaderData;
  const t = useT();
  const locale = useLocale();
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-xl flex-1 px-4 py-8">
        {!post ? (
          <p className="rounded-2xl border border-brand-100 bg-white p-6 text-center text-slate-600">{t("post.not_found")}</p>
        ) : (
          <article className="space-y-4 rounded-2xl border border-brand-100 bg-white p-5">
            <a href={post.href} className="flex items-center gap-3">
              <Avatar name={post.name} url={post.avatarUrl} size={44} />
              <span className="min-w-0">
                <span className="flex items-center gap-1 font-semibold text-ink">
                  {post.name}
                  {post.verified && <VerifiedBadge />}
                </span>
                <span className="block text-xs text-slate-500">
                  {formatDate(post.createdAt, locale)}
                  {post.edited ? ` · ${t("post.edited")}` : ""}
                </span>
              </span>
            </a>
            {post.caption && <p className="whitespace-pre-line text-slate-800">{post.caption}</p>}
            {post.images.map((src, i) => (
              <img key={src} src={src} alt={`${i + 1}/${post.images.length}`} loading="lazy" className="w-full rounded-xl bg-slate-100 object-cover" />
            ))}
            {post.video && (
              <a
                href={watchUrl(post.video.platform, post.video.ref)}
                target="_blank"
                rel="noopener noreferrer"
                className="block rounded-xl bg-brand-700 px-4 py-6 text-center font-semibold text-white hover:bg-brand-800"
              >
                ▶ {t("post.watch", { platform: PLATFORM_NAME[post.video.platform] })}
              </a>
            )}
            {post.products.length > 0 && (
              <div className="space-y-2">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{t("post.products")}</h2>
                {post.products.map((p) => (
                  <a key={p.id} href={p.href} className="block rounded-xl bg-slate-100 px-4 py-3 font-semibold text-ink hover:bg-brand-50">
                    {p.title} ›
                  </a>
                ))}
              </div>
            )}
            <p className="text-sm text-slate-500">{t("post.counts", { likes: post.likes, comments: post.comments })}</p>
            <p className="rounded-xl bg-gold-50 px-4 py-3 text-sm text-gold-800">{t("post.open_app")}</p>
          </article>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
