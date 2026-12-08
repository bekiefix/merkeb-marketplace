-- =====================================================================
-- MARZENEB — Migration 0034: profile photos, covers, store logos
-- Run once in Supabase → SQL Editor, after 0033.
--
--  • Every user: profile photo, wide cover picture, short bio — shown on
--    a public profile page (/u/…), in the header and on the account page.
--  • Every store: square logo and wide cover — shown on the store page,
--    product pages and listing cards.
--  • Photos show at once. Anyone signed in can report one; moderators
--    remove it with a reason and the owner is told why.
--  • Only name, photo, cover and bio are public. Email and phone never are.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Storage: {user_id}/avatar/…, {user_id}/cover/…, {user_id}/store/…
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-images', 'profile-images', true, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy "Users upload their own profile images"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Users delete their own profile images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'profile-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Moderators delete removed profile images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'profile-images' and private.is_moderator());
create policy "Users see their own profile image files"
  on storage.objects for select to authenticated
  using (bucket_id = 'profile-images' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.is_moderator()));

-- ---------------------------------------------------------------------
-- 2. Public profiles (separate from the private profiles table)
-- ---------------------------------------------------------------------
create table public.public_profiles (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'Marzeneb user',     -- copied from the private profile
  bio          text check (char_length(bio) <= 300),
  avatar_path  text check (avatar_path like user_id::text || '/avatar/%'),
  cover_path   text check (cover_path  like user_id::text || '/cover/%'),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
alter table public.public_profiles enable row level security;
create policy "Anyone can see public profiles" on public.public_profiles for select to anon, authenticated using (true);
revoke all on public.public_profiles from anon, authenticated;
grant select on public.public_profiles to anon, authenticated;

insert into public.public_profiles (user_id, display_name, created_at)
select id, left(coalesce(nullif(trim(display_name), ''), 'Marzeneb user'), 80), created_at from public.profiles
on conflict (user_id) do nothing;

create function private.sync_public_profile()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.public_profiles (user_id, display_name)
  values (new.id, left(coalesce(nullif(trim(new.display_name), ''), 'Marzeneb user'), 80))
  on conflict (user_id) do update set display_name = excluded.display_name, updated_at = now();
  return new;
end;
$$;
create trigger profiles_sync_public after insert or update of display_name on public.profiles
  for each row execute function private.sync_public_profile();

-- Bio and photos. Paths are files already uploaded to your own folder; null removes.
-- Returns the files no longer used, so the server can delete them.
create function public.update_public_profile(new_bio text, new_avatar_path text, new_cover_path text)
returns setof text
language plpgsql security definer set search_path = ''
as $$
declare
  me  uuid := auth.uid();
  cur public.public_profiles;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if private.is_suspended(me) then raise exception 'SUSPENDED' using errcode = 'insufficient_privilege'; end if;
  if (new_avatar_path is not null and new_avatar_path not like me::text || '/avatar/%')
     or (new_cover_path is not null and new_cover_path not like me::text || '/cover/%') then
    raise exception 'INVALID_PATH' using errcode = 'check_violation';
  end if;
  insert into public.public_profiles (user_id) values (me) on conflict (user_id) do nothing;
  select * into cur from public.public_profiles where user_id = me for update;
  update public.public_profiles
     set bio = nullif(left(trim(coalesce(new_bio, '')), 300), ''), avatar_path = new_avatar_path, cover_path = new_cover_path, updated_at = now()
   where user_id = me;
  return query select p from unnest(array[
    case when cur.avatar_path is distinct from new_avatar_path then cur.avatar_path end,
    case when cur.cover_path is distinct from new_cover_path then cur.cover_path end]) p where p is not null;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Store logo and cover
-- ---------------------------------------------------------------------
alter table public.stores add column logo_path text;
alter table public.stores add column cover_path text;
alter table public.stores add constraint stores_logo_in_folder check (logo_path like owner_id::text || '/store/%');
alter table public.stores add constraint stores_cover_in_folder check (cover_path like owner_id::text || '/store/%');

create function public.update_store_images(new_logo_path text, new_cover_path text)
returns setof text
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  st record;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if private.is_suspended(me) then raise exception 'SUSPENDED' using errcode = 'insufficient_privilege'; end if;
  if (new_logo_path is not null and new_logo_path not like me::text || '/store/%')
     or (new_cover_path is not null and new_cover_path not like me::text || '/store/%') then
    raise exception 'INVALID_PATH' using errcode = 'check_violation';
  end if;
  select id, logo_path, cover_path into st from public.stores where owner_id = me and status = 'active' for update;
  if not found then raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found'; end if;
  update public.stores set logo_path = new_logo_path, cover_path = new_cover_path where id = st.id;
  return query select p from unnest(array[
    case when st.logo_path is distinct from new_logo_path then st.logo_path end,
    case when st.cover_path is distinct from new_cover_path then st.cover_path end]) p where p is not null;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Reporting and removing photos
-- ---------------------------------------------------------------------
create table public.photo_reports (
  id           uuid primary key default gen_random_uuid(),
  photo        text not null check (photo in ('avatar', 'cover', 'store_logo', 'store_cover')),
  target_id    uuid not null,                -- user id (avatar, cover) or store id
  photo_path   text not null,                -- the exact file reported
  reporter_id  uuid not null references auth.users (id) on delete cascade,
  reason       public.report_reason not null,
  details      text check (char_length(details) <= 500),
  status       text not null default 'open' check (status in ('open', 'removed', 'dismissed')),
  created_at   timestamptz not null default now(),
  unique (photo_path, reporter_id)
);
create index photo_reports_open_idx on public.photo_reports (created_at) where status = 'open';
alter table public.photo_reports enable row level security;
create policy "Reporters see their own photo reports" on public.photo_reports for select to authenticated using (reporter_id = (select auth.uid()));
revoke all on public.photo_reports from anon, authenticated;
grant select on public.photo_reports to authenticated;

create function private.current_photo(kind text, target uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select case kind
    when 'avatar' then (select avatar_path from public.public_profiles where user_id = target)
    when 'cover' then (select cover_path from public.public_profiles where user_id = target)
    when 'store_logo' then (select logo_path from public.stores where id = target)
    when 'store_cover' then (select cover_path from public.stores where id = target)
  end;
$$;

create function public.report_photo(kind text, target uuid, report_reason text, report_details text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me   uuid := auth.uid();
  path text;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if kind not in ('avatar', 'cover', 'store_logo', 'store_cover') then raise exception 'INVALID_KIND' using errcode = 'check_violation'; end if;
  if report_reason not in ('spam', 'scam', 'abuse', 'prohibited_item', 'other') then raise exception 'INVALID_REASON' using errcode = 'check_violation'; end if;
  path := private.current_photo(kind, target);
  if path is null then raise exception 'PHOTO_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if path like me::text || '/%' then raise exception 'OWN_PHOTO' using errcode = 'check_violation'; end if;
  if (select count(*) from public.photo_reports where reporter_id = me and created_at > now() - interval '1 day') >= 30 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  insert into public.photo_reports (photo, target_id, photo_path, reporter_id, reason, details)
  values (kind, target, path, me, report_reason::public.report_reason, nullif(left(trim(coalesce(report_details, '')), 500), ''))
  on conflict (photo_path, reporter_id) do nothing;
end;
$$;

create function public.staff_photo_reports()
returns table (photo text, target_id uuid, photo_path text, owner_name text, owner_id uuid, store_slug text,
               reports bigint, reasons text[], details text[], first_reported timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return query
  select r.photo, r.target_id, r.photo_path,
         coalesce(s.name, pp.display_name), coalesce(s.owner_id, pp.user_id), s.slug,
         count(*), array_agg(distinct r.reason::text), array_remove(array_agg(r.details), null), min(r.created_at)
    from public.photo_reports r
    left join public.stores s on r.photo in ('store_logo', 'store_cover') and s.id = r.target_id
    left join public.public_profiles pp on r.photo in ('avatar', 'cover') and pp.user_id = r.target_id
   where r.status = 'open' and private.current_photo(r.photo, r.target_id) = r.photo_path
   group by r.photo, r.target_id, r.photo_path, s.name, s.owner_id, s.slug, pp.display_name, pp.user_id
   order by count(*) desc, min(r.created_at)
   limit 200;
end;
$$;

-- Removes the photo (returns the file to delete) or dismisses its reports
create function public.staff_decide_photo(kind text, target uuid, decision text, reason text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  why   text;
  path  text;
  owner uuid;
  label text;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if kind not in ('avatar', 'cover', 'store_logo', 'store_cover') or decision not in ('remove', 'dismiss') then
    raise exception 'INVALID_DECISION' using errcode = 'check_violation';
  end if;
  path := private.current_photo(kind, target);
  if path is null then raise exception 'PHOTO_NOT_FOUND' using errcode = 'no_data_found'; end if;

  if decision = 'dismiss' then
    update public.photo_reports set status = 'dismissed' where photo_path = path and status = 'open';
    return null;
  end if;

  if kind in ('avatar', 'cover') then
    owner := target;
    label := case kind when 'avatar' then 'profile photo' else 'cover picture' end;
    update public.public_profiles
       set avatar_path = case when kind = 'avatar' then null else avatar_path end,
           cover_path  = case when kind = 'cover'  then null else cover_path end,
           updated_at = now()
     where user_id = target;
  else
    select owner_id into owner from public.stores where id = target;
    label := case kind when 'store_logo' then 'store logo' else 'store cover' end;
    update public.stores
       set logo_path  = case when kind = 'store_logo'  then null else logo_path end,
           cover_path = case when kind = 'store_cover' then null else cover_path end
     where id = target;
  end if;
  update public.photo_reports set status = 'removed' where photo_path = path and status = 'open';
  perform private.log_admin_action('photo.remove', case when kind in ('avatar', 'cover') then 'user' else 'store' end, target, label, why);
  perform private.notify(owner, 'photo_removed', 'Your ' || label || ' was removed',
    'Reason: ' || why || '. You can upload a different picture.', '/account/profile');
  return path;
end;
$$;

revoke all on function public.update_public_profile(text, text, text) from public, anon;
grant execute on function public.update_public_profile(text, text, text) to authenticated;
revoke all on function public.update_store_images(text, text) from public, anon;
grant execute on function public.update_store_images(text, text) to authenticated;
revoke all on function public.report_photo(text, uuid, text, text) from public, anon;
grant execute on function public.report_photo(text, uuid, text, text) to authenticated;
revoke all on function public.staff_photo_reports() from public, anon;
grant execute on function public.staff_photo_reports() to authenticated;
revoke all on function public.staff_decide_photo(text, uuid, text, text) from public, anon;
grant execute on function public.staff_decide_photo(text, uuid, text, text) to authenticated;
