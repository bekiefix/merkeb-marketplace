-- =====================================================================
-- 0049 — Uploaded short videos (Marzeneb mobile app, Phase 6)
--
-- Until now store videos were only LINKS to YouTube, TikTok, Facebook or
-- Snapchat. Sellers can now upload their own short vertical videos from
-- the phone app. They are stored and played by Cloudflare Stream, which
-- turns each upload into adaptive streaming (HLS) in several qualities,
-- makes the thumbnail, and delivers it from data centres near the viewer.
--
--  • An uploaded video is a store video with platform = 'upload' and
--    video_ref = the Cloudflare Stream video id (32 hex characters). So
--    likes, comments, shares, reports, store follows, the Watch page and
--    staff tools all keep working for it.
--  • New statuses: 'processing' (being uploaded or converted, only the
--    owner sees it) and 'failed' (upload broken, file not a video, too
--    long…; only the owner sees it, with the reason).
--  • The upload itself never goes through Supabase. The website's server
--    asks Cloudflare for a one-time, resumable upload address (tus) with a
--    duration limit, and the phone sends the file there in 5 MB pieces.
--  • Only the website's server (with the server secret, the same one used
--    for payments) can attach a Cloudflare video to a row or mark it ready.
--    Nobody can point a row at a video they didn't upload.
--  • Followers of the store are told once the video is ready.
--  • When an uploaded video's row is deleted, its Cloudflare id goes into a
--    private list that the server uses to delete the file at Cloudflare.
--
-- Limits (checked here, again by Cloudflare, and again when processing ends):
--   3 to 180 seconds · at most 300 MB · MP4, MOV, WebM or 3GP
--   at most 10 uploads a day per seller and 3 unfinished at a time.
--
-- Safe to run once in the Supabase SQL Editor, AFTER 0048.
-- Changes no existing rows.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Columns and rules
-- ---------------------------------------------------------------------
alter table public.store_videos add column if not exists stream_host text
  check (stream_host ~ '^customer-[a-z0-9]{1,64}\.cloudflarestream\.com$');
alter table public.store_videos add column if not exists duration_s numeric(7, 2) check (duration_s > 0);
alter table public.store_videos add column if not exists upload_bytes bigint check (upload_bytes > 0);
alter table public.store_videos add column if not exists upload_expires_at timestamptz;
alter table public.store_videos add column if not exists failure_reason text check (char_length(failure_reason) <= 200);
alter table public.store_videos add column if not exists ready_at timestamptz;

-- Bug fix: 0037's thumbnail rule used {1,500}, but PostgreSQL patterns allow
-- at most 255 repeats, so saving ANY thumbnail failed with "invalid regular
-- expression". Same rule, written in a way PostgreSQL accepts.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.store_videos'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%thumbnail_url%' loop
    execute format('alter table public.store_videos drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.store_videos add constraint store_videos_thumbnail_ok
  check (char_length(thumbnail_url) <= 500 and thumbnail_url ~ '^https://[^\s]+$');

alter table public.store_videos drop constraint if exists store_videos_platform_ok;
alter table public.store_videos add constraint store_videos_platform_ok
  check (platform in ('youtube', 'tiktok', 'facebook', 'snapchat', 'upload'));
alter table public.store_videos drop constraint if exists store_videos_ref_ok;
alter table public.store_videos add constraint store_videos_ref_ok check (
  (platform = 'youtube'  and video_ref ~ '^[A-Za-z0-9_-]{11}$') or
  (platform = 'tiktok'   and video_ref ~ '^[0-9]{8,25}$') or
  (platform = 'facebook' and video_ref ~ '^[0-9]{5,25}$') or
  (platform = 'snapchat' and video_ref ~ '^[A-Za-z0-9_-]{10,200}$') or
  -- a Cloudflare Stream id, or "new-<row id>" until Cloudflare gave one
  (platform = 'upload'   and (video_ref ~ '^[0-9a-f]{32}$' or video_ref ~ '^new-[0-9a-f-]{36}$')));
alter table public.store_videos drop constraint if exists store_videos_status_ok;
alter table public.store_videos add constraint store_videos_status_ok
  check (status in ('active', 'removed', 'pending', 'rejected', 'processing', 'failed'));
-- An uploaded video is shown only with its player address
alter table public.store_videos add constraint store_videos_upload_ready
  check (platform <> 'upload' or status not in ('active', 'pending') or (stream_host is not null and video_ref ~ '^[0-9a-f]{32}$'));

create index if not exists store_videos_processing_idx on public.store_videos (owner_id, created_at) where status = 'processing';

-- Cloudflare ids whose files must be deleted (the server empties this list)
create table if not exists private.stream_deletions (
  stream_uid text primary key check (stream_uid ~ '^[0-9a-f]{32}$'),
  queued_at  timestamptz not null default now()
);
alter table private.stream_deletions enable row level security;  -- no policies: functions only
revoke all on private.stream_deletions from public, anon, authenticated;

create function private.queue_stream_deletion()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.platform = 'upload' and old.video_ref ~ '^[0-9a-f]{32}$' then
    insert into private.stream_deletions (stream_uid) values (old.video_ref) on conflict do nothing;
  end if;
  return null;
end;
$$;
revoke all on function private.queue_stream_deletion() from public, anon, authenticated;
create trigger store_videos_queue_stream_deletion after delete on public.store_videos
  for each row execute function private.queue_stream_deletion();

-- Followers were told on insert (0041). An uploaded video is inserted as
-- 'processing', so they are told when it becomes ready instead (see below).
create or replace function private.video_added_notify()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare st record;
begin
  if new.status <> 'active' then return null; end if;
  select name into st from public.stores where id = new.store_id;
  perform private.notify_followers(new.store_id, 'store_new_video', '🎬 ' || st.name || ' posted a video', new.title, '/watch/' || new.id);
  return null;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Seller: start an upload (the phone app calls this through the server)
-- ---------------------------------------------------------------------
create function public.seller_start_video_upload(file_bytes bigint, file_type text, seconds numeric, new_title text,
                                                 new_caption text, listing_ids uuid[], is_vertical boolean default true)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  st uuid;
  new_id uuid := gen_random_uuid();
begin
  if me is null or private.is_suspended(me) then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  select id into st from public.stores where owner_id = me and status = 'active';
  if st is null then raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if coalesce(lower(file_type), '') not in ('video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp') then
    raise exception 'VIDEO_FORMAT' using errcode = 'check_violation';
  end if;
  if file_bytes is null or file_bytes < 10240 or file_bytes > 314572800 then
    raise exception 'VIDEO_SIZE' using errcode = 'check_violation';
  end if;
  if seconds is null or seconds < 3 or seconds > 180 then
    raise exception 'VIDEO_DURATION' using errcode = 'check_violation';
  end if;
  if char_length(trim(coalesce(new_title, ''))) not between 1 and 150 or char_length(coalesce(new_caption, '')) > 500 then
    raise exception 'INVALID_VIDEO' using errcode = 'check_violation';
  end if;
  -- Uploads that never finished stop counting as unfinished after their address expired
  update public.store_videos set status = 'failed', failure_reason = 'upload_expired'
   where owner_id = me and status = 'processing' and upload_expires_at < now();
  if (select count(*) from public.store_videos where owner_id = me and status = 'processing') >= 3 then
    raise exception 'UPLOADS_IN_PROGRESS' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.store_videos where owner_id = me and platform = 'upload' and created_at > now() - interval '1 day') >= 10 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  insert into public.store_videos (id, store_id, owner_id, platform, video_ref, vertical, title, caption, status,
                                   upload_bytes, duration_s, upload_expires_at)
  values (new_id, st, me, 'upload', 'new-' || new_id, coalesce(is_vertical, true), trim(new_title),
          nullif(trim(coalesce(new_caption, '')), ''), 'processing', file_bytes, seconds, now() + interval '6 hours');
  perform private.set_video_items(new_id, st, listing_ids);
  return new_id;
end;
$$;
revoke all on function public.seller_start_video_upload(bigint, text, numeric, text, text, uuid[], boolean) from public, anon;
grant execute on function public.seller_start_video_upload(bigint, text, numeric, text, text, uuid[], boolean) to authenticated;

-- The owner may give up an upload that is not finished (deletes the row)
create function public.seller_cancel_video_upload(target uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.store_videos where id = target and owner_id = auth.uid() and platform = 'upload' and status in ('processing', 'failed');
  if not found then raise exception 'VIDEO_NOT_FOUND' using errcode = 'no_data_found'; end if;
end;
$$;
revoke all on function public.seller_cancel_video_upload(uuid) from public, anon;
grant execute on function public.seller_cancel_video_upload(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Server only (needs the server secret)
-- ---------------------------------------------------------------------
-- Links the row to the Cloudflare upload the server just created
create function public.server_attach_video_upload(server_secret text, target uuid, stream_uid text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.check_server_secret(server_secret);
  if stream_uid !~ '^[0-9a-f]{32}$' then raise exception 'INVALID_VIDEO' using errcode = 'check_violation'; end if;
  update public.store_videos set video_ref = stream_uid
   where id = target and platform = 'upload' and status = 'processing' and video_ref = 'new-' || target;
  if not found then raise exception 'VIDEO_NOT_FOUND' using errcode = 'no_data_found'; end if;
end;
$$;
revoke all on function public.server_attach_video_upload(text, uuid, text) from public;
grant execute on function public.server_attach_video_upload(text, uuid, text) to anon, authenticated;

-- Cloudflare finished (or failed) converting a video. Safe to call twice.
-- Returns 'active', 'failed' (the file should be deleted at Cloudflare) or 'ignored'.
create function public.server_video_processed(server_secret text, stream_uid text, is_ready boolean, seconds numeric,
                                              host text, thumbnail text, error_code text default null)
returns text
language plpgsql security definer set search_path = ''
as $$
declare v public.store_videos; st record; why text; thumb text;
begin
  perform private.check_server_secret(server_secret);
  if stream_uid !~ '^[0-9a-f]{32}$' then return 'ignored'; end if;
  select * into v from public.store_videos where platform = 'upload' and video_ref = stream_uid for update;
  if v.id is null or v.status <> 'processing' then return 'ignored'; end if;
  if error_code is not null then
    why := case when error_code in ('ERR_NON_VIDEO', 'ERR_MALFORMED_VIDEO') then 'not_a_video'
                when error_code in ('ERR_DURATION_EXCEED_CONSTRAINT') then 'too_long'
                when error_code in ('ERR_DURATION_TOO_SHORT') then 'too_short'
                else 'processing_failed' end;
  elsif not coalesce(is_ready, false) then
    return 'ignored';  -- still converting
  elsif seconds is null or seconds > 182 then
    why := 'too_long';
  elsif seconds < 2 then
    why := 'too_short';
  elsif host is null or host !~ '^customer-[a-z0-9]{1,64}\.cloudflarestream\.com$' then
    why := 'processing_failed';
  end if;
  if why is not null then
    update public.store_videos set status = 'failed', failure_reason = why where id = v.id;
    return 'failed';
  end if;
  -- Cloudflare's own thumbnail address for this video, or the default one
  thumb := 'https://' || host || '/' || stream_uid || '/thumbnails/thumbnail.jpg';
  if thumbnail is not null and starts_with(thumbnail, 'https://' || host || '/' || stream_uid || '/thumbnails/')
     and thumbnail ~ '^https://[A-Za-z0-9./_?=&%-]+$' and char_length(thumbnail) <= 400 then
    thumb := thumbnail;
  end if;
  update public.store_videos
     set status = 'active', stream_host = host, duration_s = round(seconds, 2), ready_at = now(), upload_expires_at = null,
         thumbnail_url = thumb
   where id = v.id;
  select name into st from public.stores where id = v.store_id;
  perform private.notify_followers(v.store_id, 'store_new_video', '🎬 ' || st.name || ' posted a video', v.title, '/watch/' || v.id);
  return 'active';
end;
$$;
revoke all on function public.server_video_processed(text, text, boolean, numeric, text, text, text) from public;
grant execute on function public.server_video_processed(text, text, boolean, numeric, text, text, text) to anon, authenticated;

-- Hands out up to 50 Cloudflare ids to delete, and forgets them.
-- Includes uploads that failed or expired more than a day ago (their rows are deleted).
create function public.server_take_stream_deletions(server_secret text)
returns setof text
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.check_server_secret(server_secret);
  delete from public.store_videos
   where platform = 'upload'
     and ((status = 'failed' and created_at < now() - interval '1 day')
       or (status = 'processing' and upload_expires_at < now() - interval '1 day'));
  return query
  delete from private.stream_deletions d
   where d.stream_uid in (select stream_uid from private.stream_deletions order by queued_at limit 50)
  returning d.stream_uid;
end;
$$;
revoke all on function public.server_take_stream_deletions(text) from public;
grant execute on function public.server_take_stream_deletions(text) to anon, authenticated;

-- Puts ids back if deleting them at Cloudflare failed
create function public.server_requeue_stream_deletions(server_secret text, stream_uids text[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.check_server_secret(server_secret);
  insert into private.stream_deletions (stream_uid)
  select u from unnest(coalesce(stream_uids, '{}')) u where u ~ '^[0-9a-f]{32}$'
  on conflict do nothing;
end;
$$;
revoke all on function public.server_requeue_stream_deletions(text, text[]) from public;
grant execute on function public.server_requeue_stream_deletions(text, text[]) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. The Watch feed also returns where an uploaded video plays from.
--    only_uploads: the phone app's full-screen Videos tab plays uploaded
--    videos natively (link videos open in their own app).
-- ---------------------------------------------------------------------
drop function if exists public.video_feed(integer, integer, text, uuid, boolean, uuid, text);
create function public.video_feed(how_many integer default 10, skip integer default 0, store_slug text default null,
                                  listing uuid default null, newest boolean default false, only_id uuid default null,
                                  affiliate_handle text default null, only_uploads boolean default false)
returns table (id uuid, platform text, video_ref text, vertical boolean, title text, caption text, thumbnail_url text,
               views bigint, likes bigint, created_at timestamptz, store_name text, store_slug_out text,
               store_logo text, store_verified boolean, listing_ids uuid[],
               store_id uuid, comments bigint, shares bigint, store_followers bigint, following boolean,
               affiliate_handle_out text, affiliate_name text, stream_host text, duration_s numeric, owner_id uuid)
language sql stable security definer set search_path = ''
as $$
  select v.id, v.platform, v.video_ref, v.vertical, v.title, v.caption, v.thumbnail_url, v.views, v.likes, v.created_at,
         s.name, s.slug, s.logo_path, s.verification_status = 'verified',
         array(select i.listing_id from public.store_video_items i
                 join public.listings l on l.id = i.listing_id and l.status = 'active'
                where i.video_id = v.id order by i.position),
         s.id, v.comments, v.shares, s.followers,
         exists (select 1 from public.store_follows f where f.store_id = s.id and f.user_id = auth.uid()),
         a.handle, a.display_name, v.stream_host, v.duration_s, s.owner_id
    from public.store_videos v
    join public.stores s on s.id = v.store_id and s.status = 'active'
    left join public.affiliates a on a.user_id = v.affiliate_id
   where v.status = 'active'
     and (v.affiliate_id is null or (a.status = 'approved' and private.affiliate_live()))
     and (only_id is null or v.id = only_id)
     and (store_slug is null or s.slug = store_slug)
     and (affiliate_handle is null or a.handle = lower(affiliate_handle))
     and (listing is null or exists (select 1 from public.store_video_items i where i.video_id = v.id and i.listing_id = listing))
     and (not coalesce(only_uploads, false) or v.platform = 'upload')
     -- people you blocked (or who blocked you) are hidden
     and (auth.uid() is null or not exists (
           select 1 from public.user_blocks b
            where (b.blocker_id = auth.uid() and b.blocked_id = s.owner_id) or (b.blocker_id = s.owner_id and b.blocked_id = auth.uid())))
   order by
     case when newest then extract(epoch from v.created_at) else
       (1 + v.views + v.likes * 4 + v.buy_clicks * 8) / power(extract(epoch from now() - v.created_at) / 3600 + 2, 0.8)
     end desc,
     v.created_at desc
   limit least(greatest(coalesce(how_many, 10), 1), 30) offset greatest(coalesce(skip, 0), 0);
$$;
revoke all on function public.video_feed(integer, integer, text, uuid, boolean, uuid, text, boolean) from public;
grant execute on function public.video_feed(integer, integer, text, uuid, boolean, uuid, text, boolean) to anon, authenticated;
