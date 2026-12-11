// The social feed: posts from people and stores, newest first.
import { data } from "react-router";
import type { Route } from "./+types/feed";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { PostCard } from "../components/PostCard";
import { PostComposer } from "../components/PostComposer";
import { getHeaderUser } from "../modules/auth/session.server";
import { getFeed, removePostFiles, uploadPostPhotos } from "../modules/social/posts.server";
import { POST_MAX_CHARS, postErrorKey, UUID_RE } from "../modules/social/posts";
import { seoMeta, siteUrlFrom } from "../modules/seo/seo";
import { useT } from "../i18n/useT";

export function meta({ matches }: Route.MetaArgs) {
  return seoMeta({
    siteUrl: siteUrlFrom(matches),
    path: "/feed",
    title: "Feed — Marzeneb",
    description: "What people and stores are sharing on Marzeneb: news, photos and products.",
    image: null,
  });
}

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers, headerUser, user } = await getHeaderUser(request);
  const url = new URL(request.url);
  const page = Math.max(0, Number.parseInt(url.searchParams.get("page") ?? "0", 10) || 0);
  const shareId = url.searchParams.get("share");
  const [feed, sharedRow] = await Promise.all([
    getFeed(supabase, { page }),
    user && shareId && UUID_RE.test(shareId)
      ? supabase.from("listings").select("id, title").eq("id", shareId).eq("status", "active").maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const shared = sharedRow.data ? { id: sharedRow.data.id as string, title: sharedRow.data.title as string } : null;
  return data(
    {
      headerUser, me: user?.id ?? null, staff: (headerUser?.areas?.staff ?? []).some((r) => r === "admin" || r === "moderator"),
      page, shared, ...feed,
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers, user } = await getHeaderUser(request);
  if (!user) return data({ ok: false, key: "feed.err_sign_in" }, { status: 401, headers });
  const form = await request.formData();
  if (String(form.get("intent") ?? "") !== "post") return data({ ok: false, key: "feed.err_generic" }, { status: 400, headers });
  const body = String(form.get("body") ?? "").trim();
  if (body.length > POST_MAX_CHARS) return data({ ok: false, key: "feed.err_too_long" }, { status: 400, headers });
  const listing = String(form.get("listing") ?? "");
  const up = await uploadPostPhotos(supabase, user.id, form.getAll("photos"));
  if (up.error) return data({ ok: false, key: up.error }, { status: 400, headers });
  const { error } = await supabase.rpc("create_post", {
    post_body: body, images: up.paths, listing: UUID_RE.test(listing) ? listing : null,
  });
  if (error) {
    await removePostFiles(supabase, up.paths);
    return data({ ok: false, key: postErrorKey(error.message) }, { status: 400, headers });
  }
  return data({ ok: true }, { headers });
}

export default function Feed({ loaderData }: Route.ComponentProps) {
  const { headerUser, me, staff, page, shared, posts, hasMore } = loaderData;
  const t = useT();
  return (
    <div className="flex min-h-screen flex-col bg-cream">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-2xl flex-1 px-3 py-6 sm:px-4">
        <h1 className="text-2xl font-bold text-ink">{t("feed.title")}</h1>
        <p className="mb-4 text-sm text-slate-600">{t("feed.subtitle")}</p>

        {headerUser && me ? (
          headerUser.suspended
            ? <p role="note" className="rounded-2xl bg-red-50 p-4 text-sm text-red-800">{t("feed.err_suspended")}</p>
            : page === 0 && <PostComposer name={headerUser.displayName} avatarUrl={headerUser.avatarUrl} shared={shared} />
        ) : (
          <a href="/login?next=%2Ffeed" className="block rounded-2xl bg-white p-4 text-center font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50">
            {t("feed.sign_in_to_post")}
          </a>
        )}

        <div className="mt-4 space-y-4">
          {posts.length === 0 && <p className="rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center text-sm text-slate-600">{t("feed.empty")}</p>}
          {posts.map((p) => <PostCard key={p.id} post={p} me={me} staff={staff} />)}
        </div>

        <nav aria-label={t("feed.pages")} className="mt-6 flex justify-between">
          {page > 0 ? <a href={page === 1 ? "/feed" : `/feed?page=${page - 1}`} className="font-semibold text-brand-700 hover:underline">← {t("feed.newer")}</a> : <span />}
          {hasMore && <a href={`/feed?page=${page + 1}`} className="font-semibold text-brand-700 hover:underline">{t("feed.older")} →</a>}
        </nav>
      </main>
      <SiteFooter />
    </div>
  );
}
