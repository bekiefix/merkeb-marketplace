-- =====================================================================
-- MARZENEB — Migration 0045: affiliate marketers
-- Run once in Supabase → SQL Editor, after 0044.
--
--  • Anyone signed in can apply to be an affiliate (handle, where they post,
--    how to be paid). An admin approves them.
--  • A seller opens a product or service for affiliates and sets the
--    commission: a percent of the price or a fixed amount per item.
--  • An approved affiliate makes a video (YouTube, TikTok, Facebook or
--    Snapchat), tags up to 5 open products of ONE store and submits it.
--    The store owner watches it and approves or rejects it. Approved videos
--    show on the affiliate's page (/a/handle), in Watch, on the store and on
--    the product page, marked with the affiliate's name.
--  • A buyer who watched the affiliate's video or opened their link within
--    the last 7 days and buys a product tagged in an approved video of that
--    affiliate earns the affiliate the commission (paid by the seller).
--  • The commission waits until the seller order is completed with no refund
--    and no open dispute. Then an admin pays it (telebirr or bank) and records
--    the reference — like courier payouts.
--  • The whole program works only when payments go through Marzeneb
--    ("platform" mode: test payments or a gateway) AND the admin switch is on.
-- =====================================================================

alter table public.admin_audit_log drop constraint admin_audit_log_target_type_check;
alter table public.admin_audit_log add constraint admin_audit_log_target_type_check
  check (target_type in ('user', 'store', 'listing', 'review', 'report', 'voucher', 'dispute', 'verification', 'order',
                         'settings', 'courier', 'delivery', 'promotion', 'referral', 'post', 'video', 'affiliate'));

-- ---------------------------------------------------------------------
-- 1. The admin switch (exactly one row)
-- ---------------------------------------------------------------------
create table public.affiliate_settings (
  id               boolean primary key default true check (id),
  enabled          boolean not null default false,
  attribution_days integer not null default 7 check (attribution_days between 1 and 30),
  max_percent_bps  integer not null default 5000 check (max_percent_bps between 100 and 9000), -- sellers can't offer more than this
  updated_at       timestamptz not null default now(),
  updated_by       uuid references auth.users (id) on delete set null
);
insert into public.affiliate_settings (id) values (true) on conflict do nothing;
alter table public.affiliate_settings enable row level security;
revoke all on public.affiliate_settings from anon, authenticated;

-- On = the admin switch is on AND buyers pay through Marzeneb
create function private.affiliate_live()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select a.enabled from public.affiliate_settings a where a.id), false)
     and coalesce((select p.payment_mode = 'platform' from public.platform_settings p where p.id), false);
$$;
revoke all on function private.affiliate_live() from public, anon, authenticated;

create function public.affiliate_program()
returns table (live boolean, enabled boolean, platform_payments boolean, attribution_days integer, max_percent_bps integer)
language sql stable security definer set search_path = ''
as $$
  select private.affiliate_live(), a.enabled,
         coalesce((select p.payment_mode = 'platform' from public.platform_settings p where p.id), false),
         a.attribution_days, a.max_percent_bps
    from public.affiliate_settings a where a.id;
$$;
revoke all on function public.affiliate_program() from public;
grant execute on function public.affiliate_program() to anon, authenticated;

create function public.admin_update_affiliate_settings(turn_on boolean, days integer, max_bps integer, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if days is null or days not between 1 and 30 or max_bps is null or max_bps not between 100 and 9000 then
    raise exception 'INVALID_SETTINGS' using errcode = 'check_violation';
  end if;
  update public.affiliate_settings
     set enabled = coalesce(turn_on, false), attribution_days = days, max_percent_bps = max_bps,
         updated_at = now(), updated_by = auth.uid()
   where id;
  perform private.log_admin_action('affiliate.settings', 'settings', null, case when turn_on then 'Affiliates ON' else 'Affiliates OFF' end, why,
    jsonb_build_object('enabled', turn_on, 'attribution_days', days, 'max_percent_bps', max_bps));
end;
$$;
revoke all on function public.admin_update_affiliate_settings(boolean, integer, integer, text) from public, anon;
grant execute on function public.admin_update_affiliate_settings(boolean, integer, integer, text) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Affiliates (apply → admin approves)
-- ---------------------------------------------------------------------
create table public.affiliates (
  user_id               uuid primary key references auth.users (id) on delete cascade,
  handle                text not null unique check (handle ~ '^[a-z0-9_]{3,30}$'),
  display_name          text not null check (char_length(trim(display_name)) between 2 and 80),
  bio                   text check (char_length(bio) <= 300),
  socials               text not null check (char_length(trim(socials)) between 5 and 1000), -- where they post (links)
  payout_method         text not null check (payout_method in ('telebirr', 'cbe_birr', 'mpesa', 'bank')),
  payout_provider_name  text check (char_length(payout_provider_name) <= 80),           -- bank name
  payout_account_name   text not null check (char_length(trim(payout_account_name)) between 2 and 80),
  payout_account_number text not null check (payout_account_number ~ '^[0-9+ -]{6,30}$'),
  status                text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'suspended')),
  status_reason         text check (char_length(status_reason) <= 500),
  visits                bigint not null default 0,
  created_at            timestamptz not null default now(),
  approved_at           timestamptz,
  updated_at            timestamptz not null default now()
);
create index affiliates_queue_idx on public.affiliates (status, created_at);
alter table public.affiliates enable row level security;
create policy "Affiliates see their own row" on public.affiliates for select to authenticated using (user_id = (select auth.uid()));
create policy "Admins see affiliates" on public.affiliates for select to authenticated using (private.is_admin());
grant select on public.affiliates to authenticated;

-- Affiliate videos are store videos with the affiliate's id and a review step (section 4)
alter table public.store_videos add column if not exists affiliate_id uuid references public.affiliates (user_id) on delete cascade;
alter table public.store_videos add column if not exists review_note text check (char_length(review_note) <= 500);
alter table public.store_videos add column if not exists reviewed_at timestamptz;
create index if not exists store_videos_affiliate_idx on public.store_videos (affiliate_id, created_at desc) where affiliate_id is not null;
create index if not exists store_videos_review_idx on public.store_videos (store_id, created_at) where status = 'pending';

create function public.affiliate_save_profile(new_handle text, new_name text, new_bio text, new_socials text,
                                              new_method text, new_provider text, new_account_name text, new_account_number text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  me  uuid := auth.uid();
  cur public.affiliates;
  h   text := lower(trim(coalesce(new_handle, '')));
begin
  if me is null or private.is_suspended(me) then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  select * into cur from public.affiliates where user_id = me;
  if cur.user_id is null and not private.affiliate_live() then raise exception 'PROGRAM_OFF' using errcode = 'check_violation'; end if;
  if cur.status = 'suspended' then raise exception 'SUSPENDED' using errcode = 'insufficient_privilege'; end if;
  if h !~ '^[a-z0-9_]{3,30}$' then raise exception 'BAD_HANDLE' using errcode = 'check_violation'; end if;
  if cur.status = 'approved' and h <> cur.handle then raise exception 'HANDLE_LOCKED' using errcode = 'check_violation'; end if;
  begin
    if cur.user_id is null then
      insert into public.affiliates (user_id, handle, display_name, bio, socials, payout_method, payout_provider_name,
                                     payout_account_name, payout_account_number)
      values (me, h, trim(new_name), nullif(trim(coalesce(new_bio, '')), ''), trim(new_socials), new_method,
              nullif(trim(coalesce(new_provider, '')), ''), trim(new_account_name), trim(new_account_number));
      return 'pending';
    end if;
    update public.affiliates
       set handle = h, display_name = trim(new_name), bio = nullif(trim(coalesce(new_bio, '')), ''), socials = trim(new_socials),
           payout_method = new_method, payout_provider_name = nullif(trim(coalesce(new_provider, '')), ''),
           payout_account_name = trim(new_account_name), payout_account_number = trim(new_account_number),
           -- a rejected application goes back to the queue
           status = case when status = 'rejected' then 'pending' else status end,
           status_reason = case when status = 'rejected' then null else status_reason end,
           updated_at = now()
     where user_id = me;
    return (select status from public.affiliates where user_id = me);
  exception
    when unique_violation then raise exception 'HANDLE_TAKEN' using errcode = 'check_violation';
    when check_violation then raise exception 'INVALID_PROFILE' using errcode = 'check_violation';
  end;
end;
$$;
revoke all on function public.affiliate_save_profile(text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.affiliate_save_profile(text, text, text, text, text, text, text, text) to authenticated;

create function public.admin_review_affiliate(target_user uuid, new_status text, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  why text;
  a   public.affiliates;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if new_status not in ('approved', 'rejected', 'suspended') then raise exception 'INVALID_STATUS' using errcode = 'check_violation'; end if;
  select * into a from public.affiliates where user_id = target_user for update;
  if a.user_id is null then raise exception 'AFFILIATE_NOT_FOUND' using errcode = 'no_data_found'; end if;
  update public.affiliates
     set status = new_status, status_reason = case when new_status = 'approved' then null else why end,
         approved_at = case when new_status = 'approved' then coalesce(approved_at, now()) else approved_at end,
         updated_at = now()
   where user_id = target_user;
  perform private.log_admin_action('affiliate.' || new_status, 'affiliate', target_user, '@' || a.handle, why);
  perform private.notify(target_user,
    case new_status when 'approved' then 'affiliate_approved' when 'rejected' then 'affiliate_rejected' else 'affiliate_suspended' end,
    case new_status when 'approved' then '🎉 You are a Marzeneb affiliate'
                    when 'rejected' then 'Your affiliate application was not approved'
                    else 'Your affiliate account is paused' end,
    case when new_status = 'approved' then 'Find products open for affiliates, make a video and submit it to the store.' else why end,
    '/affiliate');
end;
$$;
revoke all on function public.admin_review_affiliate(uuid, text, text) from public, anon;
grant execute on function public.admin_review_affiliate(uuid, text, text) to authenticated;

-- Public page /a/handle (approved affiliates only, while the program is on)
create function public.affiliate_public(target_handle text)
returns table (user_id uuid, handle text, display_name text, bio text, videos bigint, joined timestamptz)
language sql stable security definer set search_path = ''
as $$
  select a.user_id, a.handle, a.display_name, a.bio,
         (select count(*) from public.store_videos v where v.affiliate_id = a.user_id and v.status = 'active'),
         a.approved_at
    from public.affiliates a
   where a.handle = lower(target_handle) and a.status = 'approved' and private.affiliate_live();
$$;
revoke all on function public.affiliate_public(text) from public;
grant execute on function public.affiliate_public(text) to anon, authenticated;

create function public.record_affiliate_visit(target_handle text)
returns void
language sql security definer set search_path = ''
as $$
  update public.affiliates set visits = visits + 1
   where handle = lower(target_handle) and status = 'approved' and private.affiliate_live()
     and user_id is distinct from auth.uid();
$$;
revoke all on function public.record_affiliate_visit(text) from public;
grant execute on function public.record_affiliate_visit(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Sellers open listings for affiliates
-- ---------------------------------------------------------------------
create table public.affiliate_offers (
  listing_id   uuid primary key references public.listings (id) on delete cascade,
  store_id     uuid not null references public.stores (id) on delete cascade,
  kind         text not null check (kind in ('percent', 'fixed')),
  percent_bps  integer check (percent_bps between 1 and 9000),
  fixed_minor  bigint check (fixed_minor > 0),
  active       boolean not null default true,
  updated_at   timestamptz not null default now(),
  check ((kind = 'percent' and percent_bps is not null and fixed_minor is null) or
         (kind = 'fixed' and fixed_minor is not null and percent_bps is null))
);
create index affiliate_offers_store_idx on public.affiliate_offers (store_id);
alter table public.affiliate_offers enable row level security;
create policy "Anyone sees active offers" on public.affiliate_offers for select to anon, authenticated using (active);
create policy "Owners see their offers" on public.affiliate_offers for select to authenticated
  using (exists (select 1 from public.stores s where s.id = store_id and s.owner_id = (select auth.uid())));
grant select on public.affiliate_offers to anon, authenticated;

create function public.seller_set_affiliate_offer(target_listing uuid, offer_kind text, amount bigint, turn_on boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  l  record;
  max_bps integer;
begin
  if me is null or private.is_suspended(me) then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  select li.id, li.store_id, li.price_minor into l
    from public.listings li join public.stores s on s.id = li.store_id
   where li.id = target_listing and s.owner_id = me;
  if l.id is null then raise exception 'LISTING_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if not coalesce(turn_on, false) then
    update public.affiliate_offers set active = false, updated_at = now() where listing_id = l.id;
    return;
  end if;
  if not private.affiliate_live() then raise exception 'PROGRAM_OFF' using errcode = 'check_violation'; end if;
  select max_percent_bps into max_bps from public.affiliate_settings where id;
  if offer_kind = 'percent' then
    if amount is null or amount < 1 or amount > max_bps then raise exception 'BAD_COMMISSION' using errcode = 'check_violation'; end if;
  elsif offer_kind = 'fixed' then
    if amount is null or amount < 1 or amount >= l.price_minor then raise exception 'BAD_COMMISSION' using errcode = 'check_violation'; end if;
  else
    raise exception 'BAD_COMMISSION' using errcode = 'check_violation';
  end if;
  insert into public.affiliate_offers (listing_id, store_id, kind, percent_bps, fixed_minor, active, updated_at)
  values (l.id, l.store_id, offer_kind,
          case when offer_kind = 'percent' then amount::integer end,
          case when offer_kind = 'fixed' then amount end, true, now())
  on conflict (listing_id) do update
     set kind = excluded.kind, percent_bps = excluded.percent_bps, fixed_minor = excluded.fixed_minor,
         active = true, updated_at = now();
end;
$$;
revoke all on function public.seller_set_affiliate_offer(uuid, text, bigint, boolean) from public, anon;
grant execute on function public.seller_set_affiliate_offer(uuid, text, bigint, boolean) to authenticated;

-- Products open for affiliates (search for approved affiliates)
create function public.affiliate_offer_list(search text default null, how_many integer default 30, skip integer default 0)
returns table (listing_id uuid, title text, slug text, department text, price_minor bigint, store_id uuid, store_name text,
               store_slug text, kind text, percent_bps integer, fixed_minor bigint, approved_videos bigint)
language sql stable security definer set search_path = ''
as $$
  select l.id, l.title, l.slug, l.department::text, l.price_minor, s.id, s.name, s.slug, o.kind, o.percent_bps, o.fixed_minor,
         (select count(*) from public.store_video_items i join public.store_videos v on v.id = i.video_id
           where i.listing_id = l.id and v.affiliate_id is not null and v.status = 'active')
    from public.affiliate_offers o
    join public.listings l on l.id = o.listing_id and l.status = 'active'
    join public.stores s on s.id = l.store_id and s.status = 'active'
   where o.active and private.affiliate_live()
     and (search is null or trim(search) = '' or l.title ilike '%' || replace(replace(trim(search), '%', ''), '_', '') || '%'
          or s.name ilike '%' || replace(replace(trim(search), '%', ''), '_', '') || '%')
   order by o.updated_at desc
   limit least(greatest(coalesce(how_many, 30), 1), 60) offset greatest(coalesce(skip, 0), 0);
$$;
revoke all on function public.affiliate_offer_list(text, integer, integer) from public;
grant execute on function public.affiliate_offer_list(text, integer, integer) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Affiliate videos = store videos with an affiliate and a review step
-- ---------------------------------------------------------------------

do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.store_videos'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%removed%' loop
    execute format('alter table public.store_videos drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.store_videos add constraint store_videos_status_ok
  check (status in ('active', 'removed', 'pending', 'rejected'));

create policy "Affiliates see their videos" on public.store_videos for select to authenticated
  using (affiliate_id = (select auth.uid()));

-- Followers hear about a video only once it is visible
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

create function public.affiliate_submit_video(new_platform text, new_ref text, is_vertical boolean, new_title text, new_caption text,
                                              new_thumbnail text, listing_ids uuid[])
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me     uuid := auth.uid();
  ids    uuid[];
  st     record;
  new_id uuid;
begin
  if me is null or private.is_suspended(me) then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.affiliates where user_id = me and status = 'approved') then
    raise exception 'NOT_AN_AFFILIATE' using errcode = 'insufficient_privilege';
  end if;
  if not private.affiliate_live() then raise exception 'PROGRAM_OFF' using errcode = 'check_violation'; end if;
  select coalesce(array_agg(distinct x), '{}') into ids from unnest(coalesce(listing_ids, '{}')) x;
  if cardinality(ids) < 1 or cardinality(ids) > 5 then raise exception 'TAG_1_TO_5' using errcode = 'check_violation'; end if;
  -- every tag must be an active listing that is open for affiliates, all from ONE store
  if exists (select 1 from unnest(ids) x where not exists (
       select 1 from public.affiliate_offers o join public.listings l on l.id = o.listing_id and l.status = 'active'
        where o.listing_id = x and o.active)) then
    raise exception 'NOT_OPEN_FOR_AFFILIATES' using errcode = 'check_violation';
  end if;
  if (select count(distinct l.store_id) from public.listings l where l.id = any (ids)) <> 1 then
    raise exception 'ONE_STORE_PER_VIDEO' using errcode = 'check_violation';
  end if;
  select s.id, s.owner_id, s.name into st
    from public.stores s join public.listings l on l.store_id = s.id
   where l.id = ids[1] and s.status = 'active';
  if st.id is null then raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if st.owner_id = me then raise exception 'OWN_STORE' using errcode = 'check_violation'; end if;
  if (select count(*) from public.store_videos where affiliate_id = me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  begin
    insert into public.store_videos (store_id, owner_id, affiliate_id, platform, video_ref, vertical, title, caption, thumbnail_url, status)
    values (st.id, st.owner_id, me, new_platform, new_ref, coalesce(is_vertical, false), trim(new_title),
            nullif(trim(coalesce(new_caption, '')), ''), nullif(trim(coalesce(new_thumbnail, '')), ''), 'pending')
    returning id into new_id;
  exception
    when unique_violation then raise exception 'ALREADY_ADDED' using errcode = 'check_violation';
    when check_violation then raise exception 'INVALID_VIDEO' using errcode = 'check_violation';
  end;
  perform private.set_video_items(new_id, st.id, ids);
  perform private.notify(st.owner_id, 'affiliate_video_submitted', '🎬 An affiliate made a video for your store',
    (select '@' || handle from public.affiliates where user_id = me) || ': ' || left(trim(new_title), 120), '/seller/affiliates#review');
  return new_id;
end;
$$;
revoke all on function public.affiliate_submit_video(text, text, boolean, text, text, text, uuid[]) from public, anon;
grant execute on function public.affiliate_submit_video(text, text, boolean, text, text, text, uuid[]) to authenticated;

-- The affiliate withdraws a video (pending, rejected or approved)
create function public.affiliate_delete_video(target uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.store_videos where id = target and affiliate_id = auth.uid();
  if not found then raise exception 'VIDEO_NOT_FOUND' using errcode = 'no_data_found'; end if;
end;
$$;
revoke all on function public.affiliate_delete_video(uuid) from public, anon;
grant execute on function public.affiliate_delete_video(uuid) to authenticated;

-- The store owner approves or rejects an affiliate video
create function public.seller_review_affiliate_video(target uuid, approve boolean, note text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v  public.store_videos;
  st record;
  n  text := nullif(trim(coalesce(note, '')), '');
begin
  select * into v from public.store_videos where id = target and owner_id = auth.uid() and affiliate_id is not null for update;
  if v.id is null then raise exception 'VIDEO_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if v.status not in ('pending', 'rejected') and approve then raise exception 'ALREADY_REVIEWED' using errcode = 'check_violation'; end if;
  if not approve and (n is null or char_length(n) < 5) then raise exception 'NOTE_REQUIRED' using errcode = 'check_violation'; end if;
  select name into st from public.stores where id = v.store_id;
  if approve then
    update public.store_videos set status = 'active', review_note = n, reviewed_at = now(), created_at = now() where id = target;
    perform private.notify(v.affiliate_id, 'affiliate_video_approved', '✅ ' || st.name || ' approved your video',
      left(v.title, 200) || ' — it is live now. Share your link to earn.', '/affiliate/videos');
    perform private.notify_followers(v.store_id, 'store_new_video', '🎬 New video for ' || st.name, v.title, '/watch/' || v.id);
  else
    update public.store_videos set status = 'rejected', review_note = left(n, 500), reviewed_at = now() where id = target;
    perform private.notify(v.affiliate_id, 'affiliate_video_rejected', st.name || ' did not approve your video',
      left(v.title, 100) || ' — ' || left(n, 180), '/affiliate/videos');
  end if;
end;
$$;
revoke all on function public.seller_review_affiliate_video(uuid, boolean, text) from public, anon;
grant execute on function public.seller_review_affiliate_video(uuid, boolean, text) to authenticated;

-- Feed: affiliate videos only while the program is on; returns who made it.
drop function if exists public.video_feed(integer, integer, text, uuid, boolean, uuid);
create function public.video_feed(how_many integer default 10, skip integer default 0, store_slug text default null,
                                  listing uuid default null, newest boolean default false, only_id uuid default null,
                                  affiliate_handle text default null)
returns table (id uuid, platform text, video_ref text, vertical boolean, title text, caption text, thumbnail_url text,
               views bigint, likes bigint, created_at timestamptz, store_name text, store_slug_out text,
               store_logo text, store_verified boolean, listing_ids uuid[],
               store_id uuid, comments bigint, shares bigint, store_followers bigint, following boolean,
               affiliate_handle_out text, affiliate_name text)
language sql stable security definer set search_path = ''
as $$
  select v.id, v.platform, v.video_ref, v.vertical, v.title, v.caption, v.thumbnail_url, v.views, v.likes, v.created_at,
         s.name, s.slug, s.logo_path, s.verification_status = 'verified',
         array(select i.listing_id from public.store_video_items i
                 join public.listings l on l.id = i.listing_id and l.status = 'active'
                where i.video_id = v.id order by i.position),
         s.id, v.comments, v.shares, s.followers,
         exists (select 1 from public.store_follows f where f.store_id = s.id and f.user_id = auth.uid()),
         a.handle, a.display_name
    from public.store_videos v
    join public.stores s on s.id = v.store_id and s.status = 'active'
    left join public.affiliates a on a.user_id = v.affiliate_id
   where v.status = 'active'
     and (v.affiliate_id is null or (a.status = 'approved' and private.affiliate_live()))
     and (only_id is null or v.id = only_id)
     and (store_slug is null or s.slug = store_slug)
     and (affiliate_handle is null or a.handle = lower(affiliate_handle))
     and (listing is null or exists (select 1 from public.store_video_items i where i.video_id = v.id and i.listing_id = listing))
   order by
     case when newest then extract(epoch from v.created_at) else
       (1 + v.views + v.likes * 4 + v.buy_clicks * 8) / power(extract(epoch from now() - v.created_at) / 3600 + 2, 0.8)
     end desc,
     v.created_at desc
   limit least(greatest(coalesce(how_many, 10), 1), 30) offset greatest(coalesce(skip, 0), 0);
$$;
revoke all on function public.video_feed(integer, integer, text, uuid, boolean, uuid, text) from public;
grant execute on function public.video_feed(integer, integer, text, uuid, boolean, uuid, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Commissions
-- ---------------------------------------------------------------------
create table public.affiliate_commissions (
  id               uuid primary key default gen_random_uuid(),
  affiliate_id     uuid not null references public.affiliates (user_id) on delete restrict,
  order_id         uuid not null references public.orders (id) on delete cascade,
  seller_order_id  uuid not null references public.seller_orders (id) on delete cascade,
  order_item_id    uuid not null unique references public.order_items (id) on delete cascade,
  store_id         uuid not null references public.stores (id) on delete cascade,
  listing_id       uuid references public.listings (id) on delete set null,
  video_id         uuid references public.store_videos (id) on delete set null,
  title            text not null,
  base_minor       bigint not null check (base_minor >= 0),   -- item total after its share of the coupon
  rate_kind        text not null check (rate_kind in ('percent', 'fixed')),
  rate_value       bigint not null check (rate_value > 0),    -- bps or birr cents per item
  amount_minor     bigint not null check (amount_minor >= 0),
  status           text not null default 'open' check (status in ('open', 'paid', 'void')),
  void_reason      text,
  paid_at          timestamptz,
  payout_reference text,
  created_at       timestamptz not null default now()
);
create index affiliate_commissions_affiliate_idx on public.affiliate_commissions (affiliate_id, created_at desc);
create index affiliate_commissions_store_idx on public.affiliate_commissions (store_id, created_at desc);
create index affiliate_commissions_open_idx on public.affiliate_commissions (affiliate_id) where status = 'open';
alter table public.affiliate_commissions enable row level security;
-- No select policies: read through the functions below (they add the state).
revoke all on public.affiliate_commissions from anon, authenticated;

alter table public.orders add column if not exists affiliate_id uuid references public.affiliates (user_id) on delete set null;

-- waiting → payable → paid, or cancelled
create function private.affiliate_commission_state(c public.affiliate_commissions)
returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when c.status = 'paid' then 'paid'
    when c.status = 'void' then 'cancelled'
    when o.status = 'cancelled' or so.status = 'cancelled' or so.refunded_minor > 0 or o.refunded_minor > 0 then 'cancelled'
    when o.status <> 'paid' or so.status <> 'completed' then 'waiting'
    when exists (select 1 from public.disputes d where d.seller_order_id = so.id and d.status in ('open', 'seller_declined', 'escalated')) then 'waiting'
    else 'payable'
  end
    from public.orders o join public.seller_orders so on so.id = c.seller_order_id
   where o.id = c.order_id;
$$;
revoke all on function private.affiliate_commission_state(public.affiliate_commissions) from public, anon, authenticated;

-- Called right after checkout with what this browser remembers.
-- Only the buyer, once, within 30 minutes of placing the order.
create function public.set_order_affiliate(target_order uuid, aff_handle text, seen_at timestamptz, via_video uuid default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  me   uuid := auth.uid();
  o    public.orders;
  aff  public.affiliates;
  days integer;
  n    integer;
begin
  if me is null or not private.affiliate_live() then return 0; end if;
  select * into o from public.orders where id = target_order and buyer_id = me for update;
  if o.id is null or o.affiliate_id is not null or o.status = 'cancelled' or o.created_at < now() - interval '30 minutes' then return 0; end if;
  select * into aff from public.affiliates where handle = lower(trim(coalesce(aff_handle, ''))) and status = 'approved';
  if aff.user_id is null or aff.user_id = me then return 0; end if;
  select attribution_days into days from public.affiliate_settings where id;
  if seen_at is null or seen_at > now() + interval '5 minutes' or seen_at < now() - make_interval(days => days) then return 0; end if;

  insert into public.affiliate_commissions (affiliate_id, order_id, seller_order_id, order_item_id, store_id, listing_id, video_id,
                                            title, base_minor, rate_kind, rate_value, amount_minor)
  select aff.user_id, o.id, so.id, it.id, so.store_id, it.listing_id, vid.id, it.title, b.base, off.kind,
         coalesce(off.percent_bps::bigint, off.fixed_minor),
         least(b.base, case when off.kind = 'percent' then (b.base * off.percent_bps + 5000) / 10000
                            else off.fixed_minor * it.quantity end)
    from public.order_items it
    join public.seller_orders so on so.id = it.seller_order_id
    join public.stores s on s.id = so.store_id
    join public.affiliate_offers off on off.listing_id = it.listing_id and off.active
    cross join lateral (
      select greatest(it.line_total_minor - case when so.subtotal_minor > 0
                        then (so.discount_minor * it.line_total_minor) / so.subtotal_minor else 0 end, 0) as base
    ) b
    -- the affiliate must have an approved video that tags this product (prefer the one the buyer watched)
    cross join lateral (
      select v.id from public.store_videos v join public.store_video_items i on i.video_id = v.id and i.listing_id = it.listing_id
       where v.affiliate_id = aff.user_id and v.status = 'active'
       order by (v.id = via_video) desc, v.created_at desc limit 1
    ) vid
   where it.order_id = o.id and o.payment_mode = 'platform' and s.owner_id <> aff.user_id;
  get diagnostics n = row_count;
  if n > 0 then
    update public.orders set affiliate_id = aff.user_id where id = o.id;
  end if;
  return n;
end;
$$;
revoke all on function public.set_order_affiliate(uuid, text, timestamptz, uuid) from public, anon;
grant execute on function public.set_order_affiliate(uuid, text, timestamptz, uuid) to authenticated;

-- When a paid order includes affiliate sales, tell the affiliate (once)
create function private.affiliate_sale_notify()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare total bigint;
begin
  if new.status = 'paid' and old.status is distinct from 'paid' and new.affiliate_id is not null then
    select coalesce(sum(amount_minor), 0) into total from public.affiliate_commissions where order_id = new.id;
    perform private.notify(new.affiliate_id, 'affiliate_sale', '🛍️ Someone bought from your video',
      'You will earn ' || to_char(total / 100.0, 'FM999,999,990.00') || ' ETB when the order is completed.', '/affiliate/earnings');
  end if;
  return null;
end;
$$;
create trigger orders_affiliate_sale after update of status on public.orders
  for each row execute function private.affiliate_sale_notify();

-- Rows for the affiliate's earnings page
create function public.affiliate_my_commissions(how_many integer default 100)
returns table (id uuid, created_at timestamptz, title text, store_name text, order_number text, base_minor bigint,
               rate_kind text, rate_value bigint, amount_minor bigint, state text, paid_at timestamptz, payout_reference text)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.created_at, c.title, s.name, o.order_number, c.base_minor, c.rate_kind, c.rate_value, c.amount_minor,
         private.affiliate_commission_state(c), c.paid_at, c.payout_reference
    from public.affiliate_commissions c
    join public.orders o on o.id = c.order_id
    join public.stores s on s.id = c.store_id
   where c.affiliate_id = auth.uid()
   order by c.created_at desc
   limit least(greatest(coalesce(how_many, 100), 1), 500);
$$;
revoke all on function public.affiliate_my_commissions(integer) from public, anon;
grant execute on function public.affiliate_my_commissions(integer) to authenticated;

-- The seller sees what affiliates earned on their sales (it comes out of the seller's part)
create function public.seller_affiliate_commissions(how_many integer default 100)
returns table (id uuid, created_at timestamptz, title text, affiliate_handle text, order_number text, seller_order_id uuid,
               base_minor bigint, rate_kind text, rate_value bigint, amount_minor bigint, state text)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.created_at, c.title, a.handle, o.order_number, c.seller_order_id, c.base_minor, c.rate_kind, c.rate_value,
         c.amount_minor, private.affiliate_commission_state(c)
    from public.affiliate_commissions c
    join public.orders o on o.id = c.order_id
    join public.affiliates a on a.user_id = c.affiliate_id
    join public.stores s on s.id = c.store_id and s.owner_id = auth.uid()
   order by c.created_at desc
   limit least(greatest(coalesce(how_many, 100), 1), 500);
$$;
revoke all on function public.seller_affiliate_commissions(integer) from public, anon;
grant execute on function public.seller_affiliate_commissions(integer) to authenticated;

-- ADMIN: who is owed money now
create function public.admin_affiliate_payouts()
returns table (affiliate_id uuid, handle text, display_name text, payout_method text, payout_provider_name text,
               payout_account_name text, payout_account_number text, sales bigint, amount_minor bigint, oldest timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return query
  select a.user_id, a.handle, a.display_name, a.payout_method, a.payout_provider_name, a.payout_account_name, a.payout_account_number,
         count(*), sum(c.amount_minor)::bigint, min(c.created_at)
    from public.affiliate_commissions c join public.affiliates a on a.user_id = c.affiliate_id
   where c.status = 'open' and private.affiliate_commission_state(c) = 'payable'
   group by a.user_id, a.handle, a.display_name, a.payout_method, a.payout_provider_name, a.payout_account_name, a.payout_account_number
   order by min(c.created_at);
end;
$$;
revoke all on function public.admin_affiliate_payouts() from public, anon;
grant execute on function public.admin_affiliate_payouts() to authenticated;

create function public.admin_mark_affiliate_paid(target_affiliate uuid, reference text, reason text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  why   text;
  ref   text := nullif(trim(coalesce(reference, '')), '');
  total bigint;
  n     integer;
  h     text;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if ref is null or char_length(ref) > 120 then raise exception 'REFERENCE_REQUIRED' using errcode = 'check_violation'; end if;
  with paid as (
    update public.affiliate_commissions c set status = 'paid', paid_at = now(), payout_reference = ref
     where c.affiliate_id = target_affiliate and c.status = 'open' and private.affiliate_commission_state(c) = 'payable'
    returning c.amount_minor
  )
  select coalesce(sum(amount_minor), 0), count(*) into total, n from paid;
  if n = 0 then raise exception 'NOTHING_OWED' using errcode = 'no_data_found'; end if;
  select handle into h from public.affiliates where user_id = target_affiliate;
  perform private.log_admin_action('affiliate.payout', 'affiliate', target_affiliate, '@' || h || ' — ' || n || ' sales', why,
    jsonb_build_object('amount_minor', total, 'reference', ref));
  perform private.notify(target_affiliate, 'affiliate_paid', '💸 Marzeneb paid your commission',
    to_char(total / 100.0, 'FM999,999,990.00') || ' ETB for ' || n || ' sale' || case when n = 1 then '' else 's' end || '. Reference: ' || ref,
    '/affiliate/earnings');
  return total;
end;
$$;
revoke all on function public.admin_mark_affiliate_paid(uuid, text, text) from public, anon;
grant execute on function public.admin_mark_affiliate_paid(uuid, text, text) to authenticated;

-- ADMIN: cancel one commission (fraud, mistake)
create function public.admin_void_affiliate_commission(target uuid, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  update public.affiliate_commissions set status = 'void', void_reason = why where id = target and status = 'open';
  if not found then raise exception 'COMMISSION_NOT_FOUND' using errcode = 'no_data_found'; end if;
  perform private.log_admin_action('affiliate.void', 'affiliate', target, 'commission', why);
end;
$$;
revoke all on function public.admin_void_affiliate_commission(uuid, text) from public, anon;
grant execute on function public.admin_void_affiliate_commission(uuid, text) to authenticated;

-- Totals for the affiliate dashboard
create function public.affiliate_summary()
returns table (status text, handle text, visits bigint, videos_live bigint, videos_pending bigint,
               waiting_minor bigint, payable_minor bigint, paid_minor bigint, sales bigint)
language sql stable security definer set search_path = ''
as $$
  select a.status, a.handle, a.visits,
         (select count(*) from public.store_videos v where v.affiliate_id = a.user_id and v.status = 'active'),
         (select count(*) from public.store_videos v where v.affiliate_id = a.user_id and v.status = 'pending'),
         coalesce(sum(c.amount_minor) filter (where x.state = 'waiting'), 0)::bigint,
         coalesce(sum(c.amount_minor) filter (where x.state = 'payable'), 0)::bigint,
         coalesce(sum(c.amount_minor) filter (where x.state = 'paid'), 0)::bigint,
         count(c.id) filter (where x.state <> 'cancelled')
    from public.affiliates a
    left join public.affiliate_commissions c on c.affiliate_id = a.user_id
    left join lateral (select private.affiliate_commission_state(c) as state) x on c.id is not null
   where a.user_id = auth.uid()
   group by a.user_id, a.status, a.handle, a.visits;
$$;
revoke all on function public.affiliate_summary() from public, anon;
grant execute on function public.affiliate_summary() to authenticated;
