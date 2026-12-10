-- =====================================================================
-- MARZENEB — Migration 0044: Facebook and Snapchat videos
-- Run once in Supabase → SQL Editor, after 0043. Safe to run again.
--
-- Store videos can now also come from Facebook (videos and reels) and
-- Snapchat (Spotlight). As before, Marzeneb saves only the link (video id);
-- the video plays in the platform's own player.
-- =====================================================================

do $$
declare c record;
begin
  -- remove the old "youtube or tiktok only" rules (their names were chosen by Postgres)
  for c in select conname from pg_constraint
            where conrelid = 'public.store_videos'::regclass and contype = 'c'
              and (pg_get_constraintdef(oid) like '%platform%') loop
    execute format('alter table public.store_videos drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.store_videos add constraint store_videos_platform_ok
  check (platform in ('youtube', 'tiktok', 'facebook', 'snapchat'));
alter table public.store_videos add constraint store_videos_ref_ok check (
  (platform = 'youtube'  and video_ref ~ '^[A-Za-z0-9_-]{11}$') or
  (platform = 'tiktok'   and video_ref ~ '^[0-9]{8,25}$') or
  (platform = 'facebook' and video_ref ~ '^[0-9]{5,25}$') or
  (platform = 'snapchat' and video_ref ~ '^[A-Za-z0-9_-]{10,200}$')
);
