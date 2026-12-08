-- =====================================================================
-- MARZENEB — Migration 0037: store videos (YouTube and TikTok)
-- Run once in Supabase → SQL Editor, after 0036.
--
--  • A store owner pastes a YouTube or TikTok link and tags up to 5 of their
--    own products or services. Marzeneb keeps only the link (video id): the
--    video itself stays on YouTube/TikTok and plays in their official player
--    inside Marzeneb, so buyers never leave the site.
--  • Videos show at once. Buyers can like, share and report them; staff
--    remove reported ones.
--  • Feed order mixes new and popular (views, likes and buy clicks, with
--    newer videos getting a boost).
-- =====================================================================

alter table public.admin_audit_log drop constraint admin_audit_log_target_type_check;
alter table public.admin_audit_log add constraint admin_audit_log_target_type_check
  check (target_type in ('user', 'store', 'listing', 'review', 'report', 'voucher', 'dispute', 'verification', 'order',
                         'settings', 'courier', 'delivery', 'promotion', 'referral', 'post', 'video'));

create table public.store_videos (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null references public.stores (id) on delete cascade,
  owner_id     uuid not null references auth.users (id) on delete cascade,
  platform     text not null check (platform in ('youtube', 'tiktok')),
  video_ref    text not null,
  vertical     boolean not null default false,  -- Shorts and TikToks are tall (9:16)
  title        text not null check (char_length(trim(title)) between 1 and 150),
  caption      text check (char_length(caption) <= 500),
  thumbnail_url text check (thumbnail_url ~ '^https://[^\s]{1,500}$'),
  status       text not null default 'active' check (status in ('active', 'removed')),
  removed_reason text,
  views        bigint not null default 0,
  likes        bigint not null default 0,
  buy_clicks   bigint not null default 0,
  created_at   timestamptz not null default now(),
  check ((platform = 'youtube' and video_ref ~ '^[A-Za-z0-9_-]{11}$') or (platform = 'tiktok' and video_ref ~ '^[0-9]{8,25}$')),
  unique (store_id, platform, video_ref)
);
create index store_videos_store_idx on public.store_videos (store_id, created_at desc) where status = 'active';
create index store_videos_feed_idx on public.store_videos (created_at desc) where status = 'active';

create table public.store_video_items (
  video_id   uuid not null references public.store_videos (id) on delete cascade,
  listing_id uuid not null references public.listings (id) on delete cascade,
  position   smallint not null check (position between 1 and 5),
  primary key (video_id, listing_id)
);
create index store_video_items_listing_idx on public.store_video_items (listing_id);

create table public.store_video_likes (
  video_id   uuid not null references public.store_videos (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (video_id, user_id)
);

create table public.video_reports (
  id          bigint generated always as identity primary key,
  video_id    uuid not null references public.store_videos (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason      public.report_reason not null,
  details     text check (char_length(details) <= 500),
  status      text not null default 'open' check (status in ('open', 'dismissed', 'actioned')),
  created_at  timestamptz not null default now(),
  unique (video_id, reporter_id)
);

alter table public.store_videos enable row level security;
alter table public.store_video_items enable row level security;
alter table public.store_video_likes enable row level security;
alter table public.video_reports enable row level security;

create policy "Anyone sees active videos of active stores" on public.store_videos for select to anon, authenticated
  using (status = 'active' and exists (select 1 from public.stores s where s.id = store_id and s.status = 'active'));
create policy "Owners see their videos" on public.store_videos for select to authenticated using (owner_id = (select auth.uid()));
create policy "Staff see all videos" on public.store_videos for select to authenticated using (private.is_moderator());
create policy "Anyone sees tags of visible videos" on public.store_video_items for select to anon, authenticated
  using (exists (select 1 from public.store_videos v where v.id = video_id));
create policy "People see their own likes" on public.store_video_likes for select to authenticated using (user_id = (select auth.uid()));
create policy "Staff see video reports" on public.video_reports for select to authenticated using (private.is_moderator());

revoke all on public.store_videos, public.store_video_items, public.store_video_likes, public.video_reports from anon, authenticated;
grant select on public.store_videos, public.store_video_items to anon, authenticated;
grant select on public.store_video_likes, public.video_reports to authenticated;

-- ---------------------------------------------------------------------
-- Sellers
-- ---------------------------------------------------------------------
create function private.set_video_items(target uuid, store uuid, listing_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
declare ids uuid[];
begin
  select coalesce(array_agg(distinct x), '{}') into ids from unnest(coalesce(listing_ids, '{}')) x;
  if cardinality(ids) < 1 or cardinality(ids) > 5 then raise exception 'TAG_1_TO_5' using errcode = 'check_violation'; end if;
  if exists (select 1 from unnest(ids) x where not exists (
       select 1 from public.listings l where l.id = x and l.store_id = store and l.status = 'active')) then
    raise exception 'NOT_YOUR_LISTING' using errcode = 'check_violation';
  end if;
  delete from public.store_video_items where video_id = target;
  insert into public.store_video_items (video_id, listing_id, position)
  select target, l, row_number() over (order by array_position(listing_ids, l))
    from unnest(ids) l;
end;
$$;
revoke all on function private.set_video_items(uuid, uuid, uuid[]) from public, anon, authenticated;

create function public.seller_add_video(new_platform text, new_ref text, is_vertical boolean, new_title text, new_caption text,
                                        new_thumbnail text, listing_ids uuid[])
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  st uuid;
  new_id uuid;
begin
  if me is null or private.is_suspended(me) then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  select id into st from public.stores where owner_id = me and status = 'active';
  if st is null then raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if (select count(*) from public.store_videos where owner_id = me and created_at > now() - interval '1 day') >= 30 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  begin
    insert into public.store_videos (store_id, owner_id, platform, video_ref, vertical, title, caption, thumbnail_url)
    values (st, me, new_platform, new_ref, coalesce(is_vertical, false), trim(new_title), nullif(trim(coalesce(new_caption, '')), ''),
            nullif(trim(coalesce(new_thumbnail, '')), ''))
    returning id into new_id;
  exception
    when unique_violation then raise exception 'ALREADY_ADDED' using errcode = 'check_violation';
    when check_violation then raise exception 'INVALID_VIDEO' using errcode = 'check_violation';
  end;
  perform private.set_video_items(new_id, st, listing_ids);
  return new_id;
end;
$$;

create function public.seller_update_video(target uuid, new_title text, new_caption text, listing_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
declare v public.store_videos;
begin
  select * into v from public.store_videos where id = target and owner_id = auth.uid() and status = 'active';
  if v.id is null then raise exception 'VIDEO_NOT_FOUND' using errcode = 'no_data_found'; end if;
  begin
    update public.store_videos set title = trim(new_title), caption = nullif(trim(coalesce(new_caption, '')), '') where id = target;
  exception when check_violation then raise exception 'INVALID_VIDEO' using errcode = 'check_violation';
  end;
  perform private.set_video_items(target, v.store_id, listing_ids);
end;
$$;

create function public.seller_delete_video(target uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.store_videos where id = target and owner_id = auth.uid();
  if not found then raise exception 'VIDEO_NOT_FOUND' using errcode = 'no_data_found'; end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Buyers: views, buy clicks, likes, reports
-- ---------------------------------------------------------------------
create function public.record_video_event(target uuid, what text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if what = 'view' then
    update public.store_videos set views = views + 1 where id = target and status = 'active';
  elsif what = 'buy' then
    update public.store_videos set buy_clicks = buy_clicks + 1 where id = target and status = 'active';
  else
    raise exception 'INVALID_EVENT' using errcode = 'check_violation';
  end if;
end;
$$;

create function public.toggle_video_like(target uuid)
returns table (liked boolean, like_count bigint)
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.store_videos where id = target and status = 'active') then
    raise exception 'VIDEO_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from public.store_video_likes l where l.video_id = target and l.user_id = me) then
    delete from public.store_video_likes l where l.video_id = target and l.user_id = me;
    update public.store_videos set likes = greatest(likes - 1, 0) where id = target;
    liked := false;
  else
    insert into public.store_video_likes (video_id, user_id) values (target, me);
    update public.store_videos set likes = likes + 1 where id = target;
    liked := true;
  end if;
  select v.likes into like_count from public.store_videos v where v.id = target;
  return next;
end;
$$;

create function public.report_video(target uuid, report_reason text, report_details text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if report_reason not in ('spam', 'scam', 'abuse', 'prohibited_item', 'other') then raise exception 'INVALID_REASON' using errcode = 'check_violation'; end if;
  if not exists (select 1 from public.store_videos where id = target and status = 'active') then raise exception 'VIDEO_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.store_videos where id = target and owner_id = me) then raise exception 'OWN_VIDEO' using errcode = 'check_violation'; end if;
  if (select count(*) from public.video_reports where reporter_id = me and created_at > now() - interval '1 day') >= 30 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  insert into public.video_reports (video_id, reporter_id, reason, details)
  values (target, me, report_reason::public.report_reason, nullif(left(trim(coalesce(report_details, '')), 500), ''))
  on conflict (video_id, reporter_id) do nothing;
end;
$$;

-- ---------------------------------------------------------------------
-- Staff
-- ---------------------------------------------------------------------
create function public.staff_video_reports()
returns table (video_id uuid, title text, platform text, video_ref text, store_name text, store_slug text,
               reports bigint, reasons text[], details text[], first_reported timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return query
  select v.id, v.title, v.platform, v.video_ref, s.name, s.slug,
         count(*), array_agg(distinct r.reason::text), array_remove(array_agg(r.details), null), min(r.created_at)
    from public.video_reports r
    join public.store_videos v on v.id = r.video_id and v.status = 'active'
    join public.stores s on s.id = v.store_id
   where r.status = 'open'
   group by v.id, v.title, v.platform, v.video_ref, s.name, s.slug
   order by count(*) desc, min(r.created_at)
   limit 200;
end;
$$;

create function public.staff_decide_video(target uuid, decision text, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text; v public.store_videos;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if decision not in ('remove', 'dismiss') then raise exception 'INVALID_DECISION' using errcode = 'check_violation'; end if;
  select * into v from public.store_videos where id = target for update;
  if v.id is null then raise exception 'VIDEO_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if decision = 'dismiss' then
    update public.video_reports set status = 'dismissed' where video_id = target and status = 'open';
  else
    update public.store_videos set status = 'removed', removed_reason = why where id = target;
    update public.video_reports set status = 'actioned' where video_id = target and status = 'open';
    perform private.notify(v.owner_id, 'video_removed', 'A video was removed from your store',
      '"' || v.title || '" — ' || why, '/seller/videos');
  end if;
  perform private.log_admin_action('video.' || decision, 'video', target, v.title, why);
end;
$$;

-- ---------------------------------------------------------------------
-- Lists: the Watch feed, a store's videos, a listing's videos
-- ---------------------------------------------------------------------
create function public.video_feed(how_many integer default 10, skip integer default 0, store_slug text default null,
                                  listing uuid default null, newest boolean default false, only_id uuid default null)
returns table (id uuid, platform text, video_ref text, vertical boolean, title text, caption text, thumbnail_url text,
               views bigint, likes bigint, created_at timestamptz, store_name text, store_slug_out text,
               store_logo text, store_verified boolean, listing_ids uuid[])
language sql stable security definer set search_path = ''
as $$
  select v.id, v.platform, v.video_ref, v.vertical, v.title, v.caption, v.thumbnail_url, v.views, v.likes, v.created_at,
         s.name, s.slug, s.logo_path, s.verification_status = 'verified',
         array(select i.listing_id from public.store_video_items i
                 join public.listings l on l.id = i.listing_id and l.status = 'active'
                where i.video_id = v.id order by i.position)
    from public.store_videos v
    join public.stores s on s.id = v.store_id and s.status = 'active'
   where v.status = 'active'
     and (only_id is null or v.id = only_id)
     and (store_slug is null or s.slug = store_slug)
     and (listing is null or exists (select 1 from public.store_video_items i where i.video_id = v.id and i.listing_id = listing))
   order by
     case when newest then extract(epoch from v.created_at) else
       -- popular + fresh: engagement points, cooled down as the video gets older
       (1 + v.views + v.likes * 4 + v.buy_clicks * 8) / power(extract(epoch from now() - v.created_at) / 3600 + 2, 0.8)
     end desc,
     v.created_at desc
   limit least(greatest(coalesce(how_many, 10), 1), 30) offset greatest(coalesce(skip, 0), 0);
$$;

-- Header menu: add "Watch" as the 2nd link (if it isn't there)
update public.site_design
   set menu = jsonb_insert(menu, '{1}', '{"href":"/watch","label":{"en":"▶ Watch","am":"▶ ይመልከቱ","om":"▶ Ilaali","ar":"▶ شاهد","fr":"▶ Regarder"}}'::jsonb)
 where jsonb_array_length(menu) between 1 and 11 and not menu @> '[{"href":"/watch"}]'::jsonb;

-- Home page: add a "Watch and shop" row to the design if the Designer hasn't changed the rows yet
update public.site_design
   set home = home || '[{"type":"row","source":"videos","title":{"en":"Watch and shop","am":"ይመልከቱ እና ይግዙ","om":"Ilaalii bitadhu","ar":"شاهد وتسوّق","fr":"Regardez et achetez"}}]'::jsonb
 where not home @> '[{"source":"videos"}]'::jsonb;

do $$
declare f text;
begin
  foreach f in array array[
    'public.seller_add_video(text, text, boolean, text, text, text, uuid[])', 'public.seller_update_video(uuid, text, text, uuid[])',
    'public.seller_delete_video(uuid)', 'public.toggle_video_like(uuid)', 'public.report_video(uuid, text, text)',
    'public.staff_video_reports()', 'public.staff_decide_video(uuid, text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function public.record_video_event(uuid, text) from public;
grant execute on function public.record_video_event(uuid, text) to anon, authenticated;
revoke all on function public.video_feed(integer, integer, text, uuid, boolean, uuid) from public;
grant execute on function public.video_feed(integer, integer, text, uuid, boolean, uuid) to anon, authenticated;
