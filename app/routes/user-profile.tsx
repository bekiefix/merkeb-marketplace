// Public profile: photo, cover, name, short bio, and their store.
import { data } from "react-router";
import type { Route } from "./+types/user-profile";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { SocialLinks } from "../components/SocialLinks";
import { getSocialLinks } from "../modules/stores/social.server";
import { Avatar } from "../components/Avatar";
import { ReportPhoto } from "../components/ReportPhoto";
import { VerifiedBadge } from "../components/VerifiedBadge";
import { getHeaderUser } from "../modules/auth/session.server";
import { profileImageUrl } from "../modules/profiles/photos.server";
import { getFeed } from "../modules/social/posts.server";
import { PostCard } from "../components/PostCard";
import { formatDate } from "../lib/format";
import { useLocale, useT } from "../i18n/useT";

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: "Profile not found — Marzeneb" }, { name: "robots", content: "noindex" }];
  return [
    { title: `${loaderData.profile.name} — Marzeneb` },
    { name: "description", content: loaderData.profile.bio ?? `${loaderData.profile.name} on Marzeneb` },
    // People's profiles stay out of search engines; stores are what people search for
    { name: "robots", content: "noindex, follow" },
  ];
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) throw new Response("Not found", { status: 404, headers });
  const [{ data: p }, { data: store }] = await Promise.all([
    supabase.from("public_profiles").select("user_id, display_name, bio, avatar_path, cover_path, created_at").eq("user_id", params.id).maybeSingle(),
    supabase.from("stores").select("id, name, slug, city, tagline, logo_path, verification_status").eq("owner_id", params.id).eq("status", "active").maybeSingle(),
  ]);
  if (!p) throw new Response("Not found", { status: 404, headers });
  const [socials, feed] = await Promise.all([
    store ? getSocialLinks(supabase, [store.id as string]) : Promise.resolve({} as Awaited<ReturnType<typeof getSocialLinks>>),
    getFeed(supabase, { author: params.id }),
  ]);
  return data({
    headerUser,
    isMe: user?.id === params.id,
    me: user?.id ?? null,
    staff: (headerUser?.areas?.staff ?? []).some((r) => r === "admin" || r === "moderator"),
    posts: feed.posts,
    profile: {
      id: p.user_id as string, name: p.display_name as string, bio: (p.bio as string | null) ?? null, joined: p.created_at as string,
      avatarUrl: profileImageUrl(p.avatar_path as string | null), coverUrl: profileImageUrl(p.cover_path as string | null),
    },
    store: store ? {
      name: store.name as string, slug: store.slug as string, city: (store.city as string | null) ?? null, tagline: (store.tagline as string | null) ?? null,
      logoUrl: profileImageUrl(store.logo_path as string | null), verified: store.verification_status === "verified",
      social: socials[store.id as string] ?? [],
    } : null,
  }, { headers });
}

export default function UserProfile({ loaderData }: Route.ComponentProps) {
  const { headerUser, isMe, me, staff, posts, profile, store } = loaderData;
  const t = useT();
  const locale = useLocale();
  const signedIn = Boolean(headerUser) && !isMe;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="flex-1">
        <div className="relative">
          <div className="mx-auto h-40 max-w-5xl bg-brand-700 bg-cover bg-center sm:h-60 sm:rounded-b-3xl"
            style={profile.coverUrl ? { backgroundImage: `url("${profile.coverUrl}")` } : undefined} />
          {profile.coverUrl && <ReportPhoto kind="cover" target={profile.id} signedIn={signedIn} className="absolute bottom-2 end-4 rounded-full bg-white/90 px-2 py-1" />}
        </div>
        <section className="mx-auto max-w-3xl px-4 pb-16">
          <div className="-mt-14 flex flex-wrap items-end justify-between gap-3">
            <div className="rounded-full border-4 border-white bg-white"><Avatar name={profile.name} url={profile.avatarUrl} size={112} /></div>
            {isMe && <a href="/account/profile" className="rounded-full border border-brand-700 px-5 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">🖼️ {t("profile.edit")}</a>}
          </div>
          <h1 className="mt-3 text-3xl font-bold text-ink">{profile.name}</h1>
          <p className="text-sm text-slate-500">{t("profile.joined", { date: formatDate(profile.joined, locale, { month: "long", year: "numeric" }) })}</p>
          {profile.bio && <p className="mt-3 whitespace-pre-line text-slate-700">{profile.bio}</p>}
          {profile.avatarUrl && <ReportPhoto kind="avatar" target={profile.id} signedIn={signedIn} className="mt-2" />}

          {store && (
            <a href={`/store/${store.slug}`} className="mt-6 flex items-center gap-4 rounded-2xl border border-brand-100 bg-white p-4 hover:border-gold-300">
              <Avatar name={store.name} url={store.logoUrl} size={56} square />
              <span className="min-w-0 flex-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t("profile.their_store")}</span>
                <span className="flex items-center gap-1 font-semibold text-ink">{store.name}{store.verified && <VerifiedBadge />}</span>
                <span className="block truncate text-sm text-slate-600">{[store.tagline, store.city].filter(Boolean).join(" · ")}</span>
              </span>
              <span aria-hidden="true" className="text-brand-700 rtl:rotate-180">→</span>
            </a>
          )}
          {store && (
            <div className="mt-2">
              <SocialLinks links={store.social} storeName={store.name} storeSlug={store.slug} />
            </div>
          )}

          <h2 className="mt-8 text-lg font-bold text-ink">{t("feed.profile_posts")}</h2>
          {isMe && <a href="/feed" className="mt-1 inline-block text-sm font-semibold text-brand-700 hover:underline">✏️ {t("feed.write_post")}</a>}
          <div className="mt-3 space-y-4">
            {posts.length === 0 && <p className="rounded-2xl border border-dashed border-brand-200 bg-white p-6 text-center text-sm text-slate-500">{t("feed.profile_empty")}</p>}
            {posts.map((p) => <PostCard key={p.id} post={p} me={me} staff={staff} />)}
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold text-ink">Profile not found</h1>
      <a href="/" className="mt-6 font-semibold text-brand-700">← Home</a>
    </div>
  );
}
