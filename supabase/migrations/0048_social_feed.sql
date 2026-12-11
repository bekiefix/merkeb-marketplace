-- =====================================================================
-- 0048 — Social feed (posts, likes, comments, follows, saves, blocks)
--
-- Used by the Marzeneb mobile app's Feed tab. The website can show the
-- same posts later: everything lives in the same database.
--
--  • Posts: a caption, up to 10 photos, an optional video LINK (YouTube,
--    TikTok, Facebook or Snapchat, the same platforms as store videos) and
--    up to 5 tagged products. A seller can post as their store.
--    Uploaded video files are not stored here (see Phase 6, short videos).
--  • Likes, saves, shares (a counter), comments with one level of replies.
--  • Follow people (store follows already exist: store_follows, 0041).
--  • Block people: neither side sees the other's posts or comments, they
--    can't comment on, like or follow each other, and follows between them
--    are removed.
--  • Report posts and comments. Staff remove them with a reason (logged in
--    admin_audit_log and the author is told why) or dismiss the reports.
--  • Only the author edits or deletes their own post or comment. The post's
--    author can also delete comments on their post. Staff remove anything.
--  • All writes go through the functions below. Nobody can insert, update
--    or delete the tables directly.
--
-- Feed order ("For you") is simple and explainable, no AI:
--   score (in hours) = time the post was made
--                      + 24 h if you follow the author or the store
--                      + up to 12 h for likes, comments and shares
--                      +  2 h if it tags a product
--   Newest-first after that. "Following" is newest-first only.
--
-- Safe to run once in the Supabase SQL Editor, AFTER 0047.
-- Changes no existing rows.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Storage for post photos: {user_id}/posts/…
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('post-images', 'post-images', true, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy "Users upload their own post images"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'post-images' and (storage.foldername(name))[1] = (select auth.uid())::text
              and (storage.foldername(name))[2] = 'posts');
create policy "Users delete their own post images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'post-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Moderators delete removed post images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'post-images' and private.is_moderator());

-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------
create table public.posts (
  id             uuid primary key default gen_random_uuid(),
  author_id      uuid not null references auth.users (id) on delete cascade,
  store_id       uuid references public.stores (id) on delete cascade,   -- set: posted as this store
  caption        text not null default '' check (char_length(caption) <= 2200),
  video_platform text check (video_platform in ('youtube', 'tiktok', 'facebook', 'snapchat')),
  video_ref      text,
  video_vertical boolean not null default false,
  status         text not null default 'active' check (status in ('active', 'removed')),
  removed_reason text,
  like_count     bigint not null default 0,
  comment_count  bigint not null default 0,
  share_count    bigint not null default 0,
  created_at     timestamptz not null default now(),
  edited_at      timestamptz,
  check ((video_platform is null) = (video_ref is null)),
  check (video_platform is null or
    (video_platform = 'youtube'  and video_ref ~ '^[A-Za-z0-9_-]{11}$') or
    (video_platform = 'tiktok'   and video_ref ~ '^[0-9]{8,25}$') or
    (video_platform = 'facebook' and video_ref ~ '^[0-9]{5,25}$') or
    (video_platform = 'snapchat' and video_ref ~ '^[A-Za-z0-9_-]{10,200}$'))
);
create index posts_feed_idx on public.posts (created_at desc, id desc) where status = 'active';
create index posts_author_idx on public.posts (author_id, created_at desc);
create index posts_store_idx on public.posts (store_id, created_at desc) where store_id is not null;

create table public.post_media (
  post_id  uuid not null references public.posts (id) on delete cascade,
  position smallint not null check (position between 1 and 10),
  path     text not null check (path ~ '^[0-9a-f-]{36}/posts/[A-Za-z0-9._-]{1,120}$'),
  width    integer check (width between 1 and 10000),
  height   integer check (height between 1 and 10000),
  primary key (post_id, position)
);

create table public.post_products (
  post_id    uuid not null references public.posts (id) on delete cascade,
  listing_id uuid not null references public.listings (id) on delete cascade,
  position   smallint not null check (position between 1 and 5),
  primary key (post_id, listing_id)
);
create index post_products_listing_idx on public.post_products (listing_id);

create table public.post_likes (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index post_likes_user_idx on public.post_likes (user_id);

create table public.post_saves (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index post_saves_user_idx on public.post_saves (user_id, created_at desc);

create table public.post_comments (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.posts (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  parent_id   uuid references public.post_comments (id) on delete cascade,
  body        text not null check (char_length(btrim(body)) between 1 and 1000),
  reply_count bigint not null default 0,
  created_at  timestamptz not null default now(),
  edited_at   timestamptz
);
create index post_comments_top_idx on public.post_comments (post_id, created_at desc) where parent_id is null;
create index post_comments_parent_idx on public.post_comments (parent_id, created_at);
create index post_comments_user_idx on public.post_comments (user_id, created_at desc);

create table public.user_follows (
  follower_id uuid not null references auth.users (id) on delete cascade,
  followee_id uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index user_follows_followee_idx on public.user_follows (followee_id);

create table public.user_blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index user_blocks_blocked_idx on public.user_blocks (blocked_id);

create table public.post_reports (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid references public.posts (id) on delete cascade,
  comment_id  uuid references public.post_comments (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason      public.report_reason not null,
  details     text check (char_length(details) <= 500),
  status      text not null default 'open' check (status in ('open', 'removed', 'dismissed')),
  created_at  timestamptz not null default now(),
  check ((post_id is null) <> (comment_id is null))
);
create unique index post_reports_one_open_post on public.post_reports (post_id, reporter_id) where status = 'open' and post_id is not null;
create unique index post_reports_one_open_comment on public.post_reports (comment_id, reporter_id) where status = 'open' and comment_id is not null;
create index post_reports_open_idx on public.post_reports (created_at) where status = 'open';

-- ---------------------------------------------------------------------
-- 3. Row-level security: reading. Nobody writes the tables directly.
-- ---------------------------------------------------------------------
-- Is either of these two people blocking the other?
create function private.blocked_between(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select a is not null and b is not null and exists (
    select 1 from public.user_blocks
     where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a));
$$;
revoke all on function private.blocked_between(uuid, uuid) from public, anon;
grant execute on function private.blocked_between(uuid, uuid) to authenticated;

alter table public.posts enable row level security;
alter table public.post_media enable row level security;
alter table public.post_products enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_saves enable row level security;
alter table public.post_comments enable row level security;
alter table public.user_follows enable row level security;
alter table public.user_blocks enable row level security;
alter table public.post_reports enable row level security;

create policy "Visitors see active posts" on public.posts for select to anon using (status = 'active');
create policy "People see active posts of people they don't block" on public.posts for select to authenticated
  using (status = 'active' and not private.blocked_between((select auth.uid()), author_id));
create policy "Authors see their own posts" on public.posts for select to authenticated
  using (author_id = (select auth.uid()));
create policy "Staff see all posts" on public.posts for select to authenticated using (private.is_moderator());
create policy "Anyone sees photos of visible posts" on public.post_media for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy "Anyone sees products of visible posts" on public.post_products for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy "People see their own likes" on public.post_likes for select to authenticated using (user_id = (select auth.uid()));
create policy "People see their own saves" on public.post_saves for select to authenticated using (user_id = (select auth.uid()));
create policy "Visitors see comments on visible posts" on public.post_comments for select to anon
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy "People see comments on visible posts" on public.post_comments for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id)
         and not private.blocked_between((select auth.uid()), user_id));
create policy "Anyone sees who follows whom" on public.user_follows for select to anon, authenticated using (true);
create policy "People see whom they block" on public.user_blocks for select to authenticated using (blocker_id = (select auth.uid()));
create policy "Reporters see their own reports" on public.post_reports for select to authenticated using (reporter_id = (select auth.uid()));
create policy "Staff see post reports" on public.post_reports for select to authenticated using (private.is_moderator());

revoke all on public.posts, public.post_media, public.post_products, public.post_likes, public.post_saves,
              public.post_comments, public.user_follows, public.user_blocks, public.post_reports from anon, authenticated;
grant select on public.posts, public.post_media, public.post_products, public.post_comments, public.user_follows to anon, authenticated;
grant select on public.post_likes, public.post_saves, public.user_blocks, public.post_reports to authenticated;

-- ---------------------------------------------------------------------
-- 4. Writing: posts
-- ---------------------------------------------------------------------
create function private.require_poster(me uuid)
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if private.is_suspended(me) then raise exception 'SUSPENDED' using errcode = 'insufficient_privilege'; end if;
end;
$$;
revoke all on function private.require_poster(uuid) from public, anon, authenticated;

-- Checks the tagged products (active, at most 5, no repeats) and saves them
create function private.set_post_products(target_post uuid, listing_ids uuid[])
returns void language plpgsql security definer set search_path = ''
as $$
declare ids uuid[] := coalesce(listing_ids, '{}');
begin
  if cardinality(ids) > 5 then raise exception 'TOO_MANY_PRODUCTS' using errcode = 'check_violation'; end if;
  if cardinality(ids) <> (select count(distinct x) from unnest(ids) x) then
    raise exception 'DUPLICATE_PRODUCT' using errcode = 'check_violation';
  end if;
  if exists (select 1 from unnest(ids) x
              where not exists (select 1 from public.listings l join public.stores s on s.id = l.store_id
                                 where l.id = x and l.status = 'active' and s.status = 'active')) then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  delete from public.post_products where post_id = target_post;
  insert into public.post_products (post_id, listing_id, position)
  select target_post, x, o::smallint from unnest(ids) with ordinality as t(x, o);
end;
$$;
revoke all on function private.set_post_products(uuid, uuid[]) from public, anon, authenticated;

create function public.create_post(
  post_caption   text,
  image_paths    text[] default '{}',
  listing_ids    uuid[] default '{}',
  as_store       boolean default false,
  video_platform text default null,
  video_ref      text default null,
  video_vertical boolean default false
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me       uuid := auth.uid();
  cap      text := btrim(coalesce(post_caption, ''));
  imgs     text[] := coalesce(image_paths, '{}');
  my_store uuid;
  new_id   uuid;
begin
  perform private.require_poster(me);
  if char_length(cap) > 2200 then raise exception 'CAPTION_TOO_LONG' using errcode = 'check_violation'; end if;
  if cardinality(imgs) > 10 then raise exception 'TOO_MANY_IMAGES' using errcode = 'check_violation'; end if;
  if exists (select 1 from unnest(imgs) p where p is null or p !~ ('^' || me::text || '/posts/[A-Za-z0-9._-]{1,120}$')) then
    raise exception 'INVALID_PATH' using errcode = 'check_violation';
  end if;
  if cardinality(imgs) <> (select count(distinct p) from unnest(imgs) p) then
    raise exception 'INVALID_PATH' using errcode = 'check_violation';
  end if;
  if cap = '' and cardinality(imgs) = 0 and video_ref is null and cardinality(coalesce(listing_ids, '{}')) = 0 then
    raise exception 'EMPTY_POST' using errcode = 'check_violation';
  end if;
  if as_store then
    select id into my_store from public.stores where owner_id = me and status = 'active';
    if my_store is null then raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found'; end if;
  end if;
  if (select count(*) from public.posts where author_id = me and created_at > now() - interval '1 day') >= 30 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  begin
    insert into public.posts (author_id, store_id, caption, video_platform, video_ref, video_vertical)
    values (me, my_store, cap, video_platform, video_ref, coalesce(video_vertical, false)) returning id into new_id;
  exception when check_violation then
    raise exception 'INVALID_VIDEO' using errcode = 'check_violation';
  end;
  insert into public.post_media (post_id, position, path)
  select new_id, o::smallint, p from unnest(imgs) with ordinality as t(p, o);
  perform private.set_post_products(new_id, listing_ids);
  return new_id;
end;
$$;

-- The author changes the caption and tagged products (photos stay)
create function public.edit_post(target uuid, post_caption text, listing_ids uuid[] default '{}')
returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid(); p public.posts; cap text := btrim(coalesce(post_caption, ''));
begin
  perform private.require_poster(me);
  select * into p from public.posts where id = target and status = 'active' for update;
  if p.id is null then raise exception 'POST_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if p.author_id <> me then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  if char_length(cap) > 2200 then raise exception 'CAPTION_TOO_LONG' using errcode = 'check_violation'; end if;
  if cap = '' and p.video_ref is null and cardinality(coalesce(listing_ids, '{}')) = 0
     and not exists (select 1 from public.post_media where post_id = target) then
    raise exception 'EMPTY_POST' using errcode = 'check_violation';
  end if;
  update public.posts set caption = cap, edited_at = now() where id = target;
  perform private.set_post_products(target, listing_ids);
end;
$$;

-- The author deletes their post. Returns its photo files so the app can delete them.
create function public.delete_post(target uuid)
returns setof text
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid(); p public.posts;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  select * into p from public.posts where id = target;
  if p.id is null then raise exception 'POST_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if p.author_id <> me then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return query select m.path from public.post_media m where m.post_id = target order by m.position;
  delete from public.posts where id = target;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Likes, saves, shares
-- ---------------------------------------------------------------------
-- A post the signed-in person may interact with (active, not blocked)
create function private.visible_post(target uuid, me uuid)
returns public.posts language plpgsql stable security definer set search_path = ''
as $$
declare p public.posts;
begin
  select * into p from public.posts where id = target and status = 'active';
  if p.id is null or private.blocked_between(me, p.author_id) then
    raise exception 'POST_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  return p;
end;
$$;
revoke all on function private.visible_post(uuid, uuid) from public, anon, authenticated;

create function public.toggle_post_like(target uuid)
returns table (liked boolean, like_count bigint)
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid(); p public.posts;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  p := private.visible_post(target, me);
  if exists (select 1 from public.post_likes l where l.post_id = target and l.user_id = me) then
    delete from public.post_likes l where l.post_id = target and l.user_id = me;
    update public.posts set like_count = greatest(posts.like_count - 1, 0) where id = target;
    liked := false;
  else
    insert into public.post_likes (post_id, user_id) values (target, me);
    update public.posts set like_count = posts.like_count + 1 where id = target;
    liked := true;
  end if;
  select x.like_count into like_count from public.posts x where x.id = target;
  return next;
end;
$$;

create function public.toggle_post_save(target uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid(); p public.posts;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  p := private.visible_post(target, me);
  if exists (select 1 from public.post_saves s where s.post_id = target and s.user_id = me) then
    delete from public.post_saves s where s.post_id = target and s.user_id = me;
    return false;
  end if;
  insert into public.post_saves (post_id, user_id) values (target, me);
  return true;
end;
$$;

-- Counts a share (the app opens the phone's share sheet itself)
create function public.record_post_share(target uuid)
returns void
language sql security definer set search_path = ''
as $$
  update public.posts set share_count = share_count + 1 where id = target and status = 'active';
$$;

-- ---------------------------------------------------------------------
-- 6. Comments (one level of replies)
-- ---------------------------------------------------------------------
create function public.add_post_comment(target_post uuid, comment_body text, reply_to uuid default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me     uuid := auth.uid();
  p      public.posts;
  parent public.post_comments;
  b      text := btrim(coalesce(comment_body, ''));
  new_id uuid;
  who    text;
begin
  perform private.require_poster(me);
  p := private.visible_post(target_post, me);
  if char_length(b) not between 1 and 1000 then raise exception 'INVALID_COMMENT' using errcode = 'check_violation'; end if;
  if (select count(*) from public.post_comments where user_id = me and created_at > now() - interval '1 day') >= 200 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  if reply_to is not null then
    select * into parent from public.post_comments where id = reply_to and post_id = target_post;
    if parent.id is null or private.blocked_between(me, parent.user_id) then
      raise exception 'COMMENT_NOT_FOUND' using errcode = 'no_data_found';
    end if;
    if parent.parent_id is not null then   -- a reply to a reply goes under the same top comment
      select * into parent from public.post_comments where id = parent.parent_id;
    end if;
  end if;
  insert into public.post_comments (post_id, user_id, parent_id, body) values (target_post, me, parent.id, b) returning id into new_id;
  update public.posts set comment_count = comment_count + 1 where id = target_post;
  if parent.id is not null then update public.post_comments set reply_count = reply_count + 1 where id = parent.id; end if;

  select coalesce(display_name, 'Someone') into who from public.public_profiles where user_id = me;
  if parent.id is not null and parent.user_id <> me then
    perform private.notify(parent.user_id, 'post_comment_reply', coalesce(who, 'Someone') || ' replied to your comment', left(b, 200), '/post/' || target_post);
  end if;
  if p.author_id <> me and (parent.id is null or parent.user_id <> p.author_id) then
    perform private.notify(p.author_id, 'post_comment', coalesce(who, 'Someone') || ' commented on your post', left(b, 200), '/post/' || target_post);
  end if;
  return new_id;
end;
$$;

create function public.edit_post_comment(target uuid, comment_body text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid(); c public.post_comments; b text := btrim(coalesce(comment_body, ''));
begin
  perform private.require_poster(me);
  select * into c from public.post_comments where id = target;
  if c.id is null then raise exception 'COMMENT_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if c.user_id <> me then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  if char_length(b) not between 1 and 1000 then raise exception 'INVALID_COMMENT' using errcode = 'check_violation'; end if;
  update public.post_comments set body = b, edited_at = now() where id = target;
end;
$$;

-- Removes a comment and its replies, keeping the counters right
create function private.drop_post_comment(c public.post_comments)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.post_comments where id = c.id;   -- replies go with it
  update public.posts set comment_count = greatest(comment_count - 1 - case when c.parent_id is null then c.reply_count else 0 end, 0)
   where id = c.post_id;
  if c.parent_id is not null then
    update public.post_comments set reply_count = greatest(reply_count - 1, 0) where id = c.parent_id;
  end if;
end;
$$;
revoke all on function private.drop_post_comment(public.post_comments) from public, anon, authenticated;

-- The comment's author or the post's author
create function public.delete_post_comment(target uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid(); c public.post_comments;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  select * into c from public.post_comments where id = target;
  if c.id is null then raise exception 'COMMENT_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if c.user_id <> me and not exists (select 1 from public.posts where id = c.post_id and author_id = me) then
    raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  perform private.drop_post_comment(c);
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Follow and block people
-- ---------------------------------------------------------------------
create function public.toggle_user_follow(target_user uuid)
returns table (following boolean, follower_count bigint)
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid(); who text;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if target_user = me then raise exception 'OWN_ACCOUNT' using errcode = 'check_violation'; end if;
  if not exists (select 1 from public.public_profiles where user_id = target_user) or private.blocked_between(me, target_user) then
    raise exception 'USER_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from public.user_follows f where f.follower_id = me and f.followee_id = target_user) then
    delete from public.user_follows f where f.follower_id = me and f.followee_id = target_user;
    following := false;
  else
    if (select count(*) from public.user_follows f where f.follower_id = me and f.created_at > now() - interval '1 day') >= 300 then
      raise exception 'TOO_MANY' using errcode = 'check_violation';
    end if;
    insert into public.user_follows (follower_id, followee_id) values (me, target_user);
    following := true;
    select coalesce(display_name, 'Someone') into who from public.public_profiles where user_id = me;
    perform private.notify(target_user, 'new_follower', coalesce(who, 'Someone') || ' started following you', '', '/u/' || me);
  end if;
  select count(*) into follower_count from public.user_follows f where f.followee_id = target_user;
  return next;
end;
$$;

create function public.set_user_block(target_user uuid, should_block boolean)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if target_user = me then raise exception 'OWN_ACCOUNT' using errcode = 'check_violation'; end if;
  if not exists (select 1 from auth.users where id = target_user) then raise exception 'USER_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if should_block then
    insert into public.user_blocks (blocker_id, blocked_id) values (me, target_user) on conflict do nothing;
    delete from public.user_follows
     where (follower_id = me and followee_id = target_user) or (follower_id = target_user and followee_id = me);
    -- stop following each other's stores too
    with gone as (
      delete from public.store_follows f
       using public.stores s
       where s.id = f.store_id
         and ((f.user_id = me and s.owner_id = target_user) or (f.user_id = target_user and s.owner_id = me))
      returning f.store_id)
    update public.stores s set followers = greatest(s.followers - (select count(*) from gone g where g.store_id = s.id), 0)
     where s.id in (select store_id from gone);
    return true;
  end if;
  delete from public.user_blocks where blocker_id = me and blocked_id = target_user;
  return false;
end;
$$;

create function public.my_blocked_users()
returns table (user_id uuid, display_name text, avatar_path text, blocked_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select b.blocked_id, coalesce(p.display_name, 'Marzeneb user'), p.avatar_path, b.created_at
    from public.user_blocks b left join public.public_profiles p on p.user_id = b.blocked_id
   where b.blocker_id = auth.uid()
   order by b.created_at desc
   limit 500;
$$;

-- ---------------------------------------------------------------------
-- 8. Reports and staff decisions
-- ---------------------------------------------------------------------
create function public.report_post(target uuid, report_reason text, report_details text default null, is_comment boolean default false)
returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid(); author uuid; r public.report_reason;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  begin
    r := report_reason::public.report_reason;
  exception when others then
    raise exception 'INVALID_REASON' using errcode = 'check_violation';
  end;
  if is_comment then
    select c.user_id into author from public.post_comments c join public.posts p on p.id = c.post_id and p.status = 'active' where c.id = target;
  else
    select p.author_id into author from public.posts p where p.id = target and p.status = 'active';
  end if;
  if author is null then raise exception 'POST_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if author = me then raise exception 'OWN_CONTENT' using errcode = 'check_violation'; end if;
  if (select count(*) from public.post_reports where reporter_id = me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  if is_comment then
    insert into public.post_reports (comment_id, reporter_id, reason, details)
    values (target, me, r, nullif(left(btrim(coalesce(report_details, '')), 500), ''))
    on conflict (comment_id, reporter_id) where status = 'open' and comment_id is not null do nothing;
  else
    insert into public.post_reports (post_id, reporter_id, reason, details)
    values (target, me, r, nullif(left(btrim(coalesce(report_details, '')), 500), ''))
    on conflict (post_id, reporter_id) where status = 'open' and post_id is not null do nothing;
  end if;
end;
$$;

-- Staff queue: one row per reported post or comment, most reported first
create function public.staff_post_reports()
returns table (target_kind text, target_id uuid, post_id uuid, author_id uuid, author_name text, excerpt text,
               reports bigint, reasons text[], details text[], first_reported timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return query
  select 'post'::text, p.id, p.id, p.author_id, coalesce(pp.display_name, 'Marzeneb user'), left(p.caption, 200),
         count(*), array_agg(distinct r.reason::text), array_remove(array_agg(r.details), null), min(r.created_at)
    from public.post_reports r join public.posts p on p.id = r.post_id
    left join public.public_profiles pp on pp.user_id = p.author_id
   where r.status = 'open'
   group by p.id, pp.display_name
  union all
  select 'comment'::text, c.id, c.post_id, c.user_id, coalesce(pp.display_name, 'Marzeneb user'), left(c.body, 200),
         count(*), array_agg(distinct r.reason::text), array_remove(array_agg(r.details), null), min(r.created_at)
    from public.post_reports r join public.post_comments c on c.id = r.comment_id
    left join public.public_profiles pp on pp.user_id = c.user_id
   where r.status = 'open'
   group by c.id, pp.display_name
   order by 7 desc, 10
   limit 200;
end;
$$;

-- Remove a post (kept hidden, with the reason) or a comment (deleted), or dismiss the reports.
-- Needs a reason; logged in admin_audit_log; the author is told why it was removed.
create function public.staff_decide_post_report(target uuid, is_comment boolean, decision text, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text; p public.posts; c public.post_comments;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  if decision not in ('remove', 'dismiss') then raise exception 'INVALID_DECISION' using errcode = 'check_violation'; end if;
  why := private.require_reason(reason);
  if is_comment then
    select * into c from public.post_comments where id = target;
    if c.id is null then raise exception 'COMMENT_NOT_FOUND' using errcode = 'no_data_found'; end if;
    if decision = 'remove' then
      perform private.log_admin_action('post.comment_removed', 'post', c.post_id, left(c.body, 200), why, jsonb_build_object('comment_id', c.id, 'author_id', c.user_id));
      perform private.notify(c.user_id, 'post_comment_removed', 'Your comment was removed', why, '/post/' || c.post_id);
      perform private.drop_post_comment(c);   -- its reports go with it
    else
      update public.post_reports set status = 'dismissed' where comment_id = target and status = 'open';
      perform private.log_admin_action('post.comment_reports_dismissed', 'post', c.post_id, left(c.body, 200), why, jsonb_build_object('comment_id', c.id));
    end if;
  else
    select * into p from public.posts where id = target;
    if p.id is null then raise exception 'POST_NOT_FOUND' using errcode = 'no_data_found'; end if;
    if decision = 'remove' then
      update public.posts set status = 'removed', removed_reason = why where id = target;
      update public.post_reports set status = 'removed' where post_id = target and status = 'open';
      perform private.log_admin_action('post.removed', 'post', target, left(p.caption, 200), why, jsonb_build_object('author_id', p.author_id));
      perform private.notify(p.author_id, 'post_removed', 'Your post was removed', why, '/post/' || target);
    else
      update public.post_reports set status = 'dismissed' where post_id = target and status = 'open';
      perform private.log_admin_action('post.reports_dismissed', 'post', target, left(p.caption, 200), why, '{}'::jsonb);
    end if;
  end if;
end;
$$;

-- Staff can also remove (or restore) a post without a report, e.g. in an emergency
create function public.staff_set_post_removed(target uuid, removed boolean, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text; p public.posts;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  select * into p from public.posts where id = target for update;
  if p.id is null then raise exception 'POST_NOT_FOUND' using errcode = 'no_data_found'; end if;
  update public.posts set status = case when removed then 'removed' else 'active' end,
                          removed_reason = case when removed then why end
   where id = target;
  perform private.log_admin_action(case when removed then 'post.removed' else 'post.restored' end, 'post', target, left(p.caption, 200), why,
                                   jsonb_build_object('author_id', p.author_id));
  if removed then perform private.notify(p.author_id, 'post_removed', 'Your post was removed', why, '/post/' || target); end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Reading: feed, comments, profiles
-- ---------------------------------------------------------------------
-- feed_mode: 'for_you' (ranked), 'following' (people and stores you follow, newest first),
--            'user' (target = user id), 'store' (target = store id), 'saved' (yours), 'one' (target = post id).
-- Paging: pass the last row's score and id as after_score / after_id to get the next page.
create function public.feed_posts(feed_mode text default 'for_you', target uuid default null, how_many integer default 15,
                                  after_score double precision default null, after_id uuid default null)
returns table (id uuid, author_id uuid, author_name text, author_avatar text,
               store_id uuid, store_name text, store_slug text, store_logo text, store_verified boolean,
               caption text, image_paths text[], video_platform text, video_ref text, video_vertical boolean,
               listing_ids uuid[], like_count bigint, comment_count bigint, share_count bigint,
               liked boolean, saved boolean, following_author boolean,
               created_at timestamptz, edited_at timestamptz, score double precision)
language plpgsql stable security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if feed_mode not in ('for_you', 'following', 'user', 'store', 'saved', 'one') then
    raise exception 'INVALID_MODE' using errcode = 'check_violation';
  end if;
  if feed_mode in ('following', 'saved') and me is null then
    raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege';
  end if;
  return query
  with base as (
    select p.*,
           exists (select 1 from public.user_follows f where f.follower_id = me and f.followee_id = p.author_id)
             or exists (select 1 from public.store_follows sf where sf.user_id = me and sf.store_id = p.store_id) as follows,
           (select sv.created_at from public.post_saves sv where sv.post_id = p.id and sv.user_id = me) as saved_at
      from public.posts p
      left join public.stores st on st.id = p.store_id
     where p.status = 'active'
       and (p.store_id is null or st.status = 'active')
       and not private.blocked_between(me, p.author_id)
       and case feed_mode
             when 'for_you'   then p.created_at > now() - interval '60 days'
             when 'following' then p.author_id = me
                                   or exists (select 1 from public.user_follows f where f.follower_id = me and f.followee_id = p.author_id)
                                   or exists (select 1 from public.store_follows sf where sf.user_id = me and sf.store_id = p.store_id)
             when 'user'      then p.author_id = target and p.store_id is null
             when 'store'     then p.store_id = target
             when 'saved'     then exists (select 1 from public.post_saves sv where sv.post_id = p.id and sv.user_id = me)
             else p.id = target
           end
  ), scored as (
    select b.*,
           case
             when feed_mode = 'saved' then extract(epoch from b.saved_at) / 3600.0
             when feed_mode = 'for_you' then
               extract(epoch from b.created_at) / 3600.0
               + case when b.follows then 24 else 0 end
               + least(12, 4 * ln(1 + b.like_count + 2 * b.comment_count + 3 * b.share_count))
               + case when exists (select 1 from public.post_products pp where pp.post_id = b.id) then 2 else 0 end
             else extract(epoch from b.created_at) / 3600.0
           end::double precision as sc
      from base b
  )
  select s.id, s.author_id, coalesce(pr.display_name, 'Marzeneb user'), pr.avatar_path,
         s.store_id, st.name, st.slug, st.logo_path, coalesce(st.verification_status = 'verified', false),
         s.caption,
         array(select m.path from public.post_media m where m.post_id = s.id order by m.position),
         s.video_platform, s.video_ref, s.video_vertical,
         array(select pp.listing_id from public.post_products pp
                 join public.listings l on l.id = pp.listing_id and l.status = 'active'
                where pp.post_id = s.id order by pp.position),
         s.like_count, s.comment_count, s.share_count,
         exists (select 1 from public.post_likes l where l.post_id = s.id and l.user_id = me),
         s.saved_at is not null,
         s.follows,
         s.created_at, s.edited_at, s.sc
    from scored s
    left join public.public_profiles pr on pr.user_id = s.author_id
    left join public.stores st on st.id = s.store_id
   where after_score is null or s.sc < after_score or (s.sc = after_score and s.id < after_id)
   order by s.sc desc, s.id desc
   limit least(greatest(coalesce(how_many, 15), 1), 30);
end;
$$;

-- Top comments (newest first) or the replies of one comment (oldest first).
-- Paging: pass the last row's created_at and id.
create function public.post_comment_list(target_post uuid, parent uuid default null, how_many integer default 20,
                                         after_time timestamptz default null, after_id uuid default null)
returns table (id uuid, parent_id uuid, body text, reply_count bigint, created_at timestamptz, edited_at timestamptz,
               author_id uuid, author_name text, author_avatar text, is_post_author boolean)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.parent_id, c.body, c.reply_count, c.created_at, c.edited_at,
         c.user_id, coalesce(p.display_name, 'Marzeneb user'), p.avatar_path, c.user_id = po.author_id
    from public.post_comments c
    join public.posts po on po.id = c.post_id and po.status = 'active'
                         and not private.blocked_between(auth.uid(), po.author_id)
    left join public.public_profiles p on p.user_id = c.user_id
   where c.post_id = target_post
     and not private.blocked_between(auth.uid(), c.user_id)
     and ((parent is null and c.parent_id is null) or c.parent_id = parent)
     and (after_time is null
          or (parent is null and (c.created_at < after_time or (c.created_at = after_time and c.id < after_id)))
          or (parent is not null and (c.created_at > after_time or (c.created_at = after_time and c.id > after_id))))
   order by case when parent is null then extract(epoch from c.created_at) else -extract(epoch from c.created_at) end desc,
            case when parent is null then c.id end desc,
            case when parent is not null then c.id end asc
   limit least(greatest(coalesce(how_many, 20), 1), 50);
$$;

-- A person's public profile with counts. Not found for people who block each other.
create function public.social_profile(target_user uuid)
returns table (user_id uuid, display_name text, bio text, avatar_path text, cover_path text,
               follower_count bigint, following_count bigint, post_count bigint,
               following boolean, follows_me boolean, blocked_by_me boolean, is_me boolean,
               store_id uuid, store_name text, store_slug text, joined_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select p.user_id, p.display_name, p.bio, p.avatar_path, p.cover_path,
         (select count(*) from public.user_follows f where f.followee_id = p.user_id),
         (select count(*) from public.user_follows f where f.follower_id = p.user_id),
         (select count(*) from public.posts x where x.author_id = p.user_id and x.status = 'active' and x.store_id is null),
         exists (select 1 from public.user_follows f where f.follower_id = auth.uid() and f.followee_id = p.user_id),
         exists (select 1 from public.user_follows f where f.follower_id = p.user_id and f.followee_id = auth.uid()),
         exists (select 1 from public.user_blocks b where b.blocker_id = auth.uid() and b.blocked_id = p.user_id),
         p.user_id = auth.uid(),
         s.id, s.name, s.slug, p.created_at
    from public.public_profiles p
    left join public.stores s on s.owner_id = p.user_id and s.status = 'active'
   where p.user_id = target_user
     and not exists (select 1 from public.user_blocks b where b.blocker_id = target_user and b.blocked_id = auth.uid());
$$;

-- ---------------------------------------------------------------------
-- 10. Who may call what
-- ---------------------------------------------------------------------
revoke all on function public.feed_posts(text, uuid, integer, double precision, uuid) from public;
grant execute on function public.feed_posts(text, uuid, integer, double precision, uuid) to anon, authenticated;
revoke all on function public.post_comment_list(uuid, uuid, integer, timestamptz, uuid) from public;
grant execute on function public.post_comment_list(uuid, uuid, integer, timestamptz, uuid) to anon, authenticated;
revoke all on function public.social_profile(uuid) from public;
grant execute on function public.social_profile(uuid) to anon, authenticated;
revoke all on function public.record_post_share(uuid) from public;
grant execute on function public.record_post_share(uuid) to anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'public.create_post(text, text[], uuid[], boolean, text, text, boolean)', 'public.edit_post(uuid, text, uuid[])',
    'public.delete_post(uuid)', 'public.toggle_post_like(uuid)', 'public.toggle_post_save(uuid)',
    'public.add_post_comment(uuid, text, uuid)', 'public.edit_post_comment(uuid, text)', 'public.delete_post_comment(uuid)',
    'public.toggle_user_follow(uuid)', 'public.set_user_block(uuid, boolean)', 'public.my_blocked_users()',
    'public.report_post(uuid, text, text, boolean)', 'public.staff_post_reports()',
    'public.staff_decide_post_report(uuid, boolean, text, text)', 'public.staff_set_post_removed(uuid, boolean, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
