-- =====================================================================
-- MARZENEB — Migration 0041: video comments, shares and store followers
-- Run once in Supabase → SQL Editor, after 0040.
--
--  • Comments on store videos, with one level of replies (like TikTok).
--    Signed-in people comment; comments show at once. People can like
--    comments. The store owner can pin one comment and delete comments on
--    their videos; authors delete their own; moderators delete any.
--  • Share count on videos.
--  • Follow stores: + on the store icon in Watch and a Follow button on the
--    store page, with a follower count. Followers get a notification when
--    the store adds a video or a new listing.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Followers
-- ---------------------------------------------------------------------
alter table public.stores add column if not exists followers bigint not null default 0;

create table public.store_follows (
  store_id   uuid not null references public.stores (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (store_id, user_id)
);
create index store_follows_user_idx on public.store_follows (user_id);
alter table public.store_follows enable row level security;
create policy "People see who they follow" on public.store_follows for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.store_follows from anon, authenticated;
grant select on public.store_follows to authenticated;

create function public.toggle_store_follow(target_store uuid)
returns table (following boolean, follower_count bigint)
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.stores where id = target_store and status = 'active') then
    raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from public.stores where id = target_store and owner_id = me) then
    raise exception 'OWN_STORE' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.store_follows f where f.store_id = target_store and f.user_id = me) then
    delete from public.store_follows f where f.store_id = target_store and f.user_id = me;
    update public.stores set followers = greatest(followers - 1, 0) where id = target_store;
    following := false;
  else
    insert into public.store_follows (store_id, user_id) values (target_store, me);
    update public.stores set followers = followers + 1 where id = target_store;
    following := true;
  end if;
  select s.followers into follower_count from public.stores s where s.id = target_store;
  return next;
end;
$$;

-- Tell followers about a new video or a newly published listing
create function private.notify_followers(store uuid, kind text, title text, body text, link text)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.notifications (user_id, kind, title, body, link)
  select f.user_id, kind, left(title, 140), left(body, 300), link from public.store_follows f where f.store_id = store;
$$;
revoke all on function private.notify_followers(uuid, text, text, text, text) from public, anon, authenticated;

create function private.video_added_notify()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare st record;
begin
  select name into st from public.stores where id = new.store_id;
  perform private.notify_followers(new.store_id, 'store_new_video', '🎬 ' || st.name || ' posted a video', new.title, '/watch/' || new.id);
  return null;
end;
$$;
create trigger store_videos_notify_followers after insert on public.store_videos
  for each row execute function private.video_added_notify();

alter table public.listings add column if not exists announced_at timestamptz;

create function private.listing_published_notify()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare st record;
begin
  if new.status = 'active' and new.announced_at is null then
    select name, slug into st from public.stores where id = new.store_id;
    update public.listings set announced_at = now() where id = new.id;
    perform private.notify_followers(new.store_id, 'store_new_listing', '🆕 New from ' || st.name, new.title,
                                     '/store/' || st.slug || '/' || new.slug);
  end if;
  return null;
end;
$$;
-- Listings that were already live before today don't send anything
update public.listings set announced_at = coalesce(created_at, now()) where status = 'active' and announced_at is null;
create trigger listings_notify_followers after insert or update of status on public.listings
  for each row execute function private.listing_published_notify();

-- ---------------------------------------------------------------------
-- Comments
-- ---------------------------------------------------------------------
alter table public.store_videos add column if not exists comments bigint not null default 0;
alter table public.store_videos add column if not exists shares bigint not null default 0;

create table public.video_comments (
  id         uuid primary key default gen_random_uuid(),
  video_id   uuid not null references public.store_videos (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  parent_id  uuid references public.video_comments (id) on delete cascade,
  body       text not null check (char_length(trim(body)) between 1 and 500),
  likes      bigint not null default 0,
  replies    bigint not null default 0,
  pinned     boolean not null default false,
  created_at timestamptz not null default now()
);
create index video_comments_video_idx on public.video_comments (video_id, created_at desc) where parent_id is null;
create index video_comments_parent_idx on public.video_comments (parent_id, created_at);
create unique index video_comments_one_pin on public.video_comments (video_id) where pinned;

create table public.video_comment_likes (
  comment_id uuid not null references public.video_comments (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  primary key (comment_id, user_id)
);

alter table public.video_comments enable row level security;
alter table public.video_comment_likes enable row level security;
create policy "Anyone reads comments of visible videos" on public.video_comments for select to anon, authenticated
  using (exists (select 1 from public.store_videos v where v.id = video_id));
create policy "People see their own comment likes" on public.video_comment_likes for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.video_comments, public.video_comment_likes from anon, authenticated;
grant select on public.video_comments to anon, authenticated;
grant select on public.video_comment_likes to authenticated;

create function public.add_video_comment(target_video uuid, comment_body text, reply_to uuid default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  v  public.store_videos;
  parent public.video_comments;
  new_id uuid;
  who text;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if private.is_suspended(me) then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  select * into v from public.store_videos where id = target_video and status = 'active';
  if v.id is null then raise exception 'VIDEO_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if char_length(trim(coalesce(comment_body, ''))) not between 1 and 500 then raise exception 'INVALID_COMMENT' using errcode = 'check_violation'; end if;
  if (select count(*) from public.video_comments where user_id = me and created_at > now() - interval '1 day') >= 100 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  if reply_to is not null then
    select * into parent from public.video_comments where id = reply_to and video_id = target_video;
    if parent.id is null then raise exception 'COMMENT_NOT_FOUND' using errcode = 'no_data_found'; end if;
    -- One level of replies: a reply to a reply goes under the same top comment
    if parent.parent_id is not null then
      select * into parent from public.video_comments where id = parent.parent_id;
    end if;
  end if;
  insert into public.video_comments (video_id, user_id, parent_id, body)
  values (target_video, me, parent.id, trim(comment_body)) returning id into new_id;
  update public.store_videos set comments = comments + 1 where id = target_video;
  if parent.id is not null then update public.video_comments set replies = replies + 1 where id = parent.id; end if;

  select coalesce(display_name, 'Someone') into who from public.public_profiles where user_id = me;
  if parent.id is not null and parent.user_id <> me then
    perform private.notify(parent.user_id, 'comment_reply', coalesce(who, 'Someone') || ' replied to your comment', left(trim(comment_body), 200), '/watch/' || target_video || '?comments=1');
  end if;
  if v.owner_id <> me and (parent.id is null or parent.user_id <> v.owner_id) then
    perform private.notify(v.owner_id, 'video_comment', coalesce(who, 'Someone') || ' commented on "' || left(v.title, 60) || '"', left(trim(comment_body), 200), '/watch/' || target_video || '?comments=1');
  end if;
  return new_id;
end;
$$;

create function public.delete_video_comment(target uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare c public.video_comments; owner uuid; removed bigint;
begin
  select * into c from public.video_comments where id = target;
  if c.id is null then raise exception 'COMMENT_NOT_FOUND' using errcode = 'no_data_found'; end if;
  select owner_id into owner from public.store_videos where id = c.video_id;
  if auth.uid() is null or not (c.user_id = auth.uid() or owner = auth.uid() or private.is_moderator()) then
    raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  removed := 1 + case when c.parent_id is null then c.replies else 0 end;
  delete from public.video_comments where id = target;  -- replies go with it
  update public.store_videos set comments = greatest(comments - removed, 0) where id = c.video_id;
  if c.parent_id is not null then update public.video_comments set replies = greatest(replies - 1, 0) where id = c.parent_id; end if;
end;
$$;

create function public.toggle_comment_like(target uuid)
returns table (liked boolean, like_count bigint)
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.video_comments where id = target) then raise exception 'COMMENT_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.video_comment_likes l where l.comment_id = target and l.user_id = me) then
    delete from public.video_comment_likes l where l.comment_id = target and l.user_id = me;
    update public.video_comments set likes = greatest(likes - 1, 0) where id = target;
    liked := false;
  else
    insert into public.video_comment_likes (comment_id, user_id) values (target, me);
    update public.video_comments set likes = likes + 1 where id = target;
    liked := true;
  end if;
  select c.likes into like_count from public.video_comments c where c.id = target;
  return next;
end;
$$;

-- The store owner pins one top comment (or unpins it)
create function public.pin_video_comment(target uuid, pin boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare c public.video_comments;
begin
  select * into c from public.video_comments where id = target and parent_id is null;
  if c.id is null then raise exception 'COMMENT_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if not exists (select 1 from public.store_videos where id = c.video_id and owner_id = auth.uid()) then
    raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  update public.video_comments set pinned = false where video_id = c.video_id and pinned;
  if pin then update public.video_comments set pinned = true where id = target; end if;
end;
$$;

-- Comments with their authors (top comments, or the replies of one comment)
create function public.video_comment_list(target_video uuid, parent uuid default null, how_many integer default 20, skip integer default 0)
returns table (id uuid, parent_id uuid, body text, likes bigint, replies bigint, pinned boolean, created_at timestamptz,
               author_id uuid, author_name text, author_avatar text, is_store_owner boolean, liked boolean)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.parent_id, c.body, c.likes, c.replies, c.pinned, c.created_at,
         c.user_id, coalesce(p.display_name, 'Marzeneb user'), p.avatar_path, c.user_id = v.owner_id,
         exists (select 1 from public.video_comment_likes l where l.comment_id = c.id and l.user_id = auth.uid())
    from public.video_comments c
    join public.store_videos v on v.id = c.video_id and v.status = 'active'
    left join public.public_profiles p on p.user_id = c.user_id
   where c.video_id = target_video
     and ((parent is null and c.parent_id is null) or c.parent_id = parent)
   order by case when parent is null then c.pinned else false end desc,
            case when parent is null then c.likes else 0 end desc,
            case when parent is null then c.created_at end desc,
            c.created_at asc
   limit least(greatest(coalesce(how_many, 20), 1), 50) offset greatest(coalesce(skip, 0), 0);
$$;

-- ---------------------------------------------------------------------
-- Shares, and the feed with the new counts
-- ---------------------------------------------------------------------
create or replace function public.record_video_event(target uuid, what text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if what = 'view' then
    update public.store_videos set views = views + 1 where id = target and status = 'active';
  elsif what = 'buy' then
    update public.store_videos set buy_clicks = buy_clicks + 1 where id = target and status = 'active';
  elsif what = 'share' then
    update public.store_videos set shares = shares + 1 where id = target and status = 'active';
  else
    raise exception 'INVALID_EVENT' using errcode = 'check_violation';
  end if;
end;
$$;

drop function public.video_feed(integer, integer, text, uuid, boolean, uuid);
create function public.video_feed(how_many integer default 10, skip integer default 0, store_slug text default null,
                                  listing uuid default null, newest boolean default false, only_id uuid default null)
returns table (id uuid, platform text, video_ref text, vertical boolean, title text, caption text, thumbnail_url text,
               views bigint, likes bigint, created_at timestamptz, store_name text, store_slug_out text,
               store_logo text, store_verified boolean, listing_ids uuid[],
               store_id uuid, comments bigint, shares bigint, store_followers bigint, following boolean)
language sql stable security definer set search_path = ''
as $$
  select v.id, v.platform, v.video_ref, v.vertical, v.title, v.caption, v.thumbnail_url, v.views, v.likes, v.created_at,
         s.name, s.slug, s.logo_path, s.verification_status = 'verified',
         array(select i.listing_id from public.store_video_items i
                 join public.listings l on l.id = i.listing_id and l.status = 'active'
                where i.video_id = v.id order by i.position),
         s.id, v.comments, v.shares, s.followers,
         exists (select 1 from public.store_follows f where f.store_id = s.id and f.user_id = auth.uid())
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


revoke all on function public.video_feed(integer, integer, text, uuid, boolean, uuid) from public;
grant execute on function public.video_feed(integer, integer, text, uuid, boolean, uuid) to anon, authenticated;
revoke all on function public.video_comment_list(uuid, uuid, integer, integer) from public;
grant execute on function public.video_comment_list(uuid, uuid, integer, integer) to anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'public.toggle_store_follow(uuid)', 'public.add_video_comment(uuid, text, uuid)', 'public.delete_video_comment(uuid)',
    'public.toggle_comment_like(uuid)', 'public.pin_video_comment(uuid, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
