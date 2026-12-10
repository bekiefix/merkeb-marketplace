import { useEffect } from "react";
import { data } from "react-router";
import type { Route } from "./+types/a.$handle";
import { SiteHeader } from "../components/SiteHeader";
import { SiteFooter } from "../components/SiteFooter";
import { VideoTile } from "../components/Videos";
import { Avatar } from "../components/Avatar";
import { getHeaderUser } from "../modules/auth/session.server";
import { getVideos } from "../modules/videos/videos.server";
import { HANDLE } from "../modules/affiliates/affiliates";
import { rememberAffiliate } from "../lib/affiliate-visit";
import { seoMeta, siteUrlFrom } from "../modules/seo/seo";
import { useT } from "../i18n/useT";

type Creator = { user_id: string; handle: string; display_name: string; bio: string | null; videos: number; joined: string | null };

export function meta({ loaderData, matches }: Route.MetaArgs) {
  const c = loaderData?.creator;
  if (!c) return [{ title: "Marzeneb" }, { name: "robots", content: "noindex" }];
  return seoMeta({
    siteUrl: siteUrlFrom(matches),
    path: `/a/${c.handle}`,
    title: `${c.display_name} (@${c.handle}) — Marzeneb`,
    description: c.bio ?? `Videos by @${c.handle} on Marzeneb. Watch and buy what you see.`,
    image: loaderData?.videos[0]?.thumbnail ?? null,
  });
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { supabase, headers, headerUser, user } = await getHeaderUser(request);
  const handle = (params.handle ?? "").toLowerCase();
  if (!HANDLE.test(handle)) throw new Response("Not found", { status: 404, headers });
  const { data: rows } = await supabase.rpc("affiliate_public", { target_handle: handle });
  const creator = (rows as Creator[] | null)?.[0] ?? null;
  if (!creator) return data({ headerUser, creator: null, videos: [] }, { status: 404, headers });
  const [videos] = await Promise.all([
    getVideos(supabase, { affiliate: handle, newest: true, limit: 30, userId: user?.id }),
    user?.id === creator.user_id ? Promise.resolve() : supabase.rpc("record_affiliate_visit", { target_handle: handle }),
  ]);
  return data({ headerUser, creator, videos }, { headers });
}

export default function AffiliatePage({ loaderData }: Route.ComponentProps) {
  const { headerUser, creator, videos } = loaderData;
  const t = useT();
  // Opening a creator's page counts as "sent by this creator" for a few days
  useEffect(() => {
    if (creator) rememberAffiliate(creator.handle);
  }, [creator]);

  return (
    <div className="flex min-h-screen flex-col bg-cream">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        {!creator ? (
          <div className="rounded-2xl bg-white p-10 text-center shadow-sm">
            <p className="text-lg font-semibold text-ink">{t("aff.not_found")}</p>
            <a href="/watch" className="mt-4 inline-block font-semibold text-brand-700 underline">▶ Watch</a>
          </div>
        ) : (
          <>
            <section className="flex flex-wrap items-center gap-4 rounded-2xl bg-white p-6 shadow-sm">
              <Avatar name={creator.display_name} url={null} size={72} />
              <div className="min-w-0 flex-1">
                <h1 className="text-2xl font-bold text-ink">{creator.display_name}</h1>
                <p className="text-slate-500">@{creator.handle} · <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-800">🎥 {t("aff.badge")}</span></p>
                {creator.bio && <p className="mt-2 max-w-2xl text-slate-700">{creator.bio}</p>}
              </div>
              {videos.length > 0 && (
                <a href={`/watch/${videos[0].id}?by=${creator.handle}`} className="rounded-full bg-brand-700 px-5 py-2.5 font-semibold text-white">▶ {t("aff.watch_all")}</a>
              )}
            </section>
            <h2 className="mt-8 text-xl font-bold text-ink">{t("aff.videos")} ({videos.length})</h2>
            {videos.length === 0 ? (
              <p className="mt-4 rounded-2xl bg-white p-8 text-center text-slate-500">{t("aff.no_videos")}</p>
            ) : (
              <ul className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {videos.map((v) => <li key={v.id}><VideoTile video={v} href={`/watch/${v.id}?by=${creator.handle}`} /></li>)}
              </ul>
            )}
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
