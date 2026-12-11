-- =====================================================================
-- MARZENEB — Migration 0047: social feed (posts)
-- Run once in Supabase → SQL Editor, after 0046 (or after 0045 if push
-- notifications are not installed yet: this file doesn't need 0046).
--
--  • Signed-in people write posts: text, up to 4 photos, and optionally
--    one product from the shop ("share a product").
--  • Anyone can read the feed. Signed-in people like and comment.
--  • Anyone signed in can report a post. Moderators hide it (with a
--    reason the author sees) or keep it; hidden posts can be restored.
--    Every decision is written to the audit log.
--  • Suspended accounts can't post, comment or like.
--  • Limits: 20 posts, 200 comments and 30 reports per person per day.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Photos: post-images/{user_id}/{uuid}.webp (public, 2 MB)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('post-images', 'post-images', true, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy "Users upload their own post images"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'post-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Users delete their own post images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'post-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Moderators delete post images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'post-images' and private.is_moderator());
create policy "Users see their own post image files"
  on storage.objects for select to authenticated
  using (bucket_id = 'post-images' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.is_moderator()));

-- ---------------------------------------------------------------------
-- 2. Posts, likes, comments, reports
-- ---------------------------------------------------------------------
create table public.posts (
  id            uuid primary key default gen_random_uuid(),
  author_id     uuid not null references auth.users (id) on delete cascade,
  body          text not null default '' check (char_length(body) <= 2000),
  image_paths   text[] not null default '{}' check (cardinality(image_paths) <= 4),
  listing_id    uuid references public.listings (id) on delete set null,
  status        text not null default 'active' check (status in ('active', 'hidden')),
  hidden_reason text check (char_length(hidden_reason) <= 1000),
  likes         bigint not null default 0,
  comments      bigint not null default 0,
  created_at    timestamptz not null default now()
);
create index posts_feed_idx on public.posts (created_at desc) where status = 'active';
create index posts_author_idx on public.posts (author_id, created_at desc);

create table public.post_likes (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.post_comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  body       text not null check (char_length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index post_comments_post_idx on public.post_comments (post_id, created_at);
create index post_comments_user_idx on public.post_comments (user_id, created_at desc);

create table public.post_reports (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.posts (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason      public.report_reason not null,
  details     text check (char_length(details) <= 500),
  status      text not null default 'open' check (status in ('open', 'reviewed', 'dismissed')),
  created_at  timestamptz not null default now(),
  unique (post_id, reporter_id)
);
create index post_reports_open_idx on public.post_reports (post_id) where status = 'open';

alter table public.posts enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_comments enable row level security;
alter table public.post_reports enable row level security;

-- Visible posts: active ones, plus your own hidden ones; moderators see all
create policy "Visitors read active posts" on public.posts for select to anon using (status = 'active');
create policy "People read active posts and their own" on public.posts for select to authenticated
  using (status = 'active' or author_id = (select auth.uid()) or private.is_moderator());
create policy "Anyone reads comments of visible posts" on public.post_comments for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = post_id and p.status = 'active'));
create policy "People see their own likes" on public.post_likes for select to authenticated using (user_id = (select auth.uid()));
create policy "Reporters see their own post reports" on public.post_reports for select to authenticated using (reporter_id = (select auth.uid()));

-- Nobody writes these tables directly: only the functions below
revoke all on public.posts, public.post_likes, public.post_comments, public.post_reports from anon, authenticated;
grant select on public.posts, public.post_comments to anon, authenticated;
grant select on public.post_likes, public.post_reports to authenticated;

-- ---------------------------------------------------------------------
-- 3. Writing
-- ---------------------------------------------------------------------
-- A new post. Photos are files already uploaded into your own folder.
create function public.create_post(post_body text, images text[] default '{}', listing uuid default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me     uuid := auth.uid();
  txt    text := btrim(coalesce(post_body, ''));
  pics   text[] := coalesce(images, '{}');
  p      text;
  new_id uuid;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if private.is_suspended(me) then raise exception 'SUSPENDED' using errcode = 'insufficient_privilege'; end if;
  if char_length(txt) > 2000 then raise exception 'TOO_LONG' using errcode = 'check_violation'; end if;
  if cardinality(pics) > 4 then raise exception 'TOO_MANY_PHOTOS' using errcode = 'check_violation'; end if;
  foreach p in array pics loop
    if p is null or p !~ ('^' || me::text || '/[0-9a-f-]{36}\.(webp|jpg|png)$') then
      raise exception 'INVALID_PATH' using errcode = 'check_violation';
    end if;
  end loop;
  if exists (select 1 from public.posts where image_paths && pics) then
    raise exception 'INVALID_PATH' using errcode = 'check_violation';
  end if;
  if listing is not null and not exists (
    select 1 from public.listings l join public.stores s on s.id = l.store_id and s.status = 'active'
     where l.id = listing and l.status = 'active') then
    raise exception 'LISTING_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if txt = '' and cardinality(pics) = 0 and listing is null then
    raise exception 'EMPTY_POST' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.posts where author_id = me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  insert into public.posts (author_id, body, image_paths, listing_id)
  values (me, txt, pics, listing) returning id into new_id;
  return new_id;
end;
$$;

-- The author (or a moderator) deletes a post. Returns the photo files to remove.
create function public.delete_post(target uuid)
returns setof text
language plpgsql security definer set search_path = ''
as $$
declare p public.posts;
begin
  select * into p from public.posts where id = target;
  if p.id is null then raise exception 'POST_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if auth.uid() is null or not (p.author_id = auth.uid() or private.is_moderator()) then
    raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  delete from public.posts where id = target;
  if p.author_id <> auth.uid() then
    perform private.log_admin_action('post.delete', 'user', p.author_id, left(p.body, 120), 'Deleted by staff');
  end if;
  return query select unnest(p.image_paths);
end;
$$;

create function public.toggle_post_like(target uuid)
returns table (liked boolean, like_count bigint)
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if private.is_suspended(me) then raise exception 'SUSPENDED' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.posts where id = target and status = 'active') then
    raise exception 'POST_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from public.post_likes l where l.post_id = target and l.user_id = me) then
    delete from public.post_likes l where l.post_id = target and l.user_id = me;
    update public.posts set likes = greatest(likes - 1, 0) where id = target;
    liked := false;
  else
    insert into public.post_likes (post_id, user_id) values (target, me);
    update public.posts set likes = likes + 1 where id = target;
    liked := true;
  end if;
  select p.likes into like_count from public.posts p where p.id = target;
  return next;
end;
$$;

create function public.add_post_comment(target uuid, comment_body text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me     uuid := auth.uid();
  p      public.posts;
  txt    text := btrim(coalesce(comment_body, ''));
  new_id uuid;
  who    text;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if private.is_suspended(me) then raise exception 'SUSPENDED' using errcode = 'insufficient_privilege'; end if;
  select * into p from public.posts where id = target and status = 'active';
  if p.id is null then raise exception 'POST_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if char_length(txt) not between 1 and 500 then raise exception 'INVALID_COMMENT' using errcode = 'check_violation'; end if;
  if (select count(*) from public.post_comments where user_id = me and created_at > now() - interval '1 day') >= 200 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  insert into public.post_comments (post_id, user_id, body) values (target, me, txt) returning id into new_id;
  update public.posts set comments = comments + 1 where id = target;
  if p.author_id <> me then
    select display_name into who from public.public_profiles where user_id = me;
    perform private.notify(p.author_id, 'post_comment', coalesce(who, 'Someone') || ' commented on your post',
                           left(txt, 200), '/feed/' || target);
  end if;
  return new_id;
end;
$$;

-- The comment's author, the post's author or a moderator deletes a comment
create function public.delete_post_comment(target uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare c public.post_comments; owner uuid;
begin
  select * into c from public.post_comments where id = target;
  if c.id is null then raise exception 'COMMENT_NOT_FOUND' using errcode = 'no_data_found'; end if;
  select author_id into owner from public.posts where id = c.post_id;
  if auth.uid() is null or not (c.user_id = auth.uid() or owner = auth.uid() or private.is_moderator()) then
    raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  delete from public.post_comments where id = target;
  update public.posts set comments = greatest(comments - 1, 0) where id = c.post_id;
end;
$$;

create function public.report_post(target uuid, report_reason text, report_details text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare me uuid := auth.uid(); p public.posts;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if report_reason not in ('spam', 'scam', 'abuse', 'prohibited_item', 'other') then
    raise exception 'INVALID_REASON' using errcode = 'check_violation';
  end if;
  select * into p from public.posts where id = target and status = 'active';
  if p.id is null then raise exception 'POST_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if p.author_id = me then raise exception 'OWN_POST' using errcode = 'check_violation'; end if;
  if (select count(*) from public.post_reports where reporter_id = me and created_at > now() - interval '1 day') >= 30 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  insert into public.post_reports (post_id, reporter_id, reason, details)
  values (target, me, report_reason::public.report_reason, nullif(left(btrim(coalesce(report_details, '')), 500), ''))
  on conflict (post_id, reporter_id) do nothing;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Reading
-- ---------------------------------------------------------------------
-- The feed, newest first. only_author: one person's posts. only_id: one post
-- (your own hidden post, or any post for moderators, is shown there too).
create function public.post_feed(how_many integer default 20, skip integer default 0,
                                 only_author uuid default null, only_id uuid default null)
returns table (id uuid, body text, image_paths text[], status text, hidden_reason text, likes bigint, comments bigint,
               created_at timestamptz, author_id uuid, author_name text, author_avatar text,
               author_store_slug text, author_store_name text, author_verified boolean, liked boolean,
               listing_id uuid, listing_title text, listing_price_minor bigint, listing_currency text,
               listing_store_slug text, listing_slug text, listing_thumb text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.body, p.image_paths, p.status,
         case when p.author_id = auth.uid() or private.is_moderator() then p.hidden_reason end,
         p.likes, p.comments, p.created_at,
         p.author_id, coalesce(pp.display_name, 'Marzeneb user'), pp.avatar_path,
         st.slug, st.name, coalesce(st.verification_status = 'verified', false),
         exists (select 1 from public.post_likes l where l.post_id = p.id and l.user_id = auth.uid()),
         l.id, l.title, l.price_minor, l.currency::text, ls.slug, l.slug,
         (select i.thumb_path from public.listing_images i where i.listing_id = l.id order by i.position, i.created_at limit 1)
    from public.posts p
    left join public.public_profiles pp on pp.user_id = p.author_id
    left join lateral (select s.slug, s.name, s.verification_status from public.stores s
                        where s.owner_id = p.author_id and s.status = 'active' limit 1) st on true
    left join public.listings l on l.id = p.listing_id and l.status = 'active'
    left join public.stores ls on ls.id = l.store_id and ls.status = 'active'
   where (only_author is null or p.author_id = only_author)
     and (only_id is null or p.id = only_id)
     and (
       (p.status = 'active' and not private.is_suspended(p.author_id))
       or (only_id is not null and (p.author_id = auth.uid() or private.is_moderator()))
     )
   order by p.created_at desc, p.id
   limit least(greatest(coalesce(how_many, 20), 1), 50) offset greatest(coalesce(skip, 0), 0);
$$;

create function public.post_comment_list(target uuid, how_many integer default 50, skip integer default 0)
returns table (id uuid, body text, created_at timestamptz, author_id uuid, author_name text, author_avatar text)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.body, c.created_at, c.user_id, coalesce(pp.display_name, 'Marzeneb user'), pp.avatar_path
    from public.post_comments c
    join public.posts p on p.id = c.post_id and p.status = 'active'
    left join public.public_profiles pp on pp.user_id = c.user_id
   where c.post_id = target and not private.is_suspended(c.user_id)
   order by c.created_at, c.id
   limit least(greatest(coalesce(how_many, 50), 1), 100) offset greatest(coalesce(skip, 0), 0);
$$;

-- ---------------------------------------------------------------------
-- 5. Moderation (admin panel → Posts)
-- ---------------------------------------------------------------------
create function public.staff_post_reports(only_filter text default 'reported')
returns table (id uuid, body text, image_paths text[], status text, hidden_reason text, created_at timestamptz,
               author_id uuid, author_name text, open_reports bigint, reasons text[], details text[])
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return query
  select p.id, p.body, p.image_paths, p.status, p.hidden_reason, p.created_at, p.author_id,
         coalesce(pp.display_name, 'Marzeneb user'),
         (select count(*) from public.post_reports r where r.post_id = p.id and r.status = 'open'),
         coalesce((select array_agg(distinct r.reason::text) from public.post_reports r where r.post_id = p.id and r.status = 'open'), '{}'),
         coalesce((select array_agg(r.details) from public.post_reports r where r.post_id = p.id and r.status = 'open' and r.details is not null), '{}')
    from public.posts p
    left join public.public_profiles pp on pp.user_id = p.author_id
   where case only_filter
           when 'hidden' then p.status = 'hidden'
           when 'recent' then true
           else exists (select 1 from public.post_reports r where r.post_id = p.id and r.status = 'open')
         end
   order by case when only_filter = 'reported'
                 then (select count(*) from public.post_reports r where r.post_id = p.id and r.status = 'open') end desc nulls last,
            p.created_at desc
   limit 200;
end;
$$;

-- hide: the author is told why. restore: back in the feed. dismiss: reports closed, post stays.
create function public.staff_decide_post(target uuid, decision text, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text; p public.posts;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if decision not in ('hide', 'restore', 'dismiss') then raise exception 'INVALID_DECISION' using errcode = 'check_violation'; end if;
  select * into p from public.posts where id = target for update;
  if p.id is null then raise exception 'POST_NOT_FOUND' using errcode = 'no_data_found'; end if;

  if decision = 'hide' then
    update public.posts set status = 'hidden', hidden_reason = why where id = target;
    update public.post_reports set status = 'reviewed' where post_id = target and status = 'open';
    perform private.notify(p.author_id, 'post_removed', 'Your post was removed',
      'Reason: ' || why || '. Contact support if you think this is a mistake.', '/feed/' || target);
  elsif decision = 'restore' then
    if p.status <> 'hidden' then raise exception 'NOT_HIDDEN' using errcode = 'check_violation'; end if;
    update public.posts set status = 'active', hidden_reason = null where id = target;
    perform private.notify(p.author_id, 'post_restored', 'Your post is back', why, '/feed/' || target);
  else
    update public.post_reports set status = 'dismissed' where post_id = target and status = 'open';
  end if;
  perform private.log_admin_action('post.' || decision, 'user', p.author_id, left(p.body, 120), why,
                                   jsonb_build_object('post_id', target));
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Who may call what
-- ---------------------------------------------------------------------
revoke all on function public.post_feed(integer, integer, uuid, uuid) from public;
grant execute on function public.post_feed(integer, integer, uuid, uuid) to anon, authenticated;
revoke all on function public.post_comment_list(uuid, integer, integer) from public;
grant execute on function public.post_comment_list(uuid, integer, integer) to anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'public.create_post(text, text[], uuid)', 'public.delete_post(uuid)', 'public.toggle_post_like(uuid)',
    'public.add_post_comment(uuid, text)', 'public.delete_post_comment(uuid)', 'public.report_post(uuid, text, text)',
    'public.staff_post_reports(text)', 'public.staff_decide_post(uuid, text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
