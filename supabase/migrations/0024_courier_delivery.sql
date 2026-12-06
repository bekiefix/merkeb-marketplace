-- =====================================================================
-- MARZENEB — Migration 0024: courier delivery (delivery people)
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0023.
--
-- Any registered user can apply to become a courier (ID card, face photo,
-- tip account). Admin/moderator approve. At checkout the buyer can choose
-- "Marzeneb courier" and drop a pin; the fee = base + per-km (straight line),
-- set by the admin, paid by the buyer TO THE COURIER on arrival.
--
-- Flow per seller part of an order:
--   waiting_payment → open (paid; listed for couriers) → accepted (first
--   courier to accept) → picked_up (seller handed over AND courier confirmed)
--   → arrived → delivered (buyer: "I received it") → completed (courier:
--   "delivery fee received"). Live location while active.
--
-- Privacy: full ID card only for the courier and staff. Buyer and seller of
-- the order see face photo, name, phone, last 4 ID digits, rating and the
-- tip account. Exact pickup/drop pins only for the people of that order.
-- PROTOTYPE: test with SAMPLE ID cards only — never real ones.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Delivery settings (admin) — in the same one-row settings table
-- ---------------------------------------------------------------------
alter table public.platform_settings
  add column delivery_enabled        boolean not null default false,
  add column delivery_base_fee_minor bigint  not null default 5000 check (delivery_base_fee_minor between 0 and 100000),
  add column delivery_per_km_minor   bigint  not null default 1500 check (delivery_per_km_minor between 0 and 50000),
  add column delivery_max_km         integer not null default 30   check (delivery_max_km between 1 and 500);

create function public.delivery_settings()
returns table (delivery_enabled boolean, delivery_base_fee_minor bigint, delivery_per_km_minor bigint, delivery_max_km integer)
language sql stable security definer set search_path = ''
as $$
  select s.delivery_enabled, s.delivery_base_fee_minor, s.delivery_per_km_minor, s.delivery_max_km
    from public.platform_settings s where s.id;
$$;
revoke all on function public.delivery_settings() from public;
grant execute on function public.delivery_settings() to anon, authenticated;

alter table public.admin_audit_log drop constraint admin_audit_log_target_type_check;
alter table public.admin_audit_log add constraint admin_audit_log_target_type_check
  check (target_type in ('user', 'store', 'listing', 'review', 'report', 'voucher', 'dispute', 'verification', 'order', 'settings', 'courier', 'delivery'));

create function public.admin_update_delivery_settings(enabled boolean, base_fee bigint, per_km bigint, max_km integer, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  why text;
  old public.platform_settings%rowtype;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if enabled is null or base_fee is null or base_fee not between 0 and 100000 or per_km is null or per_km not between 0 and 50000
     or max_km is null or max_km not between 1 and 500 then
    raise exception 'INVALID_SETTING' using errcode = 'check_violation';
  end if;
  select * into old from public.platform_settings where id for update;
  update public.platform_settings
     set delivery_enabled = enabled, delivery_base_fee_minor = base_fee, delivery_per_km_minor = per_km,
         delivery_max_km = max_km, updated_at = now(), updated_by = auth.uid()
   where id;
  perform private.log_admin_action('delivery_settings_changed', 'settings', null, 'Delivery settings', why,
    jsonb_build_object(
      'before', jsonb_build_object('enabled', old.delivery_enabled, 'base_fee_minor', old.delivery_base_fee_minor, 'per_km_minor', old.delivery_per_km_minor, 'max_km', old.delivery_max_km),
      'after',  jsonb_build_object('enabled', enabled, 'base_fee_minor', base_fee, 'per_km_minor', per_km, 'max_km', max_km)));
end;
$$;
revoke all on function public.admin_update_delivery_settings(boolean, bigint, bigint, integer, text) from public, anon;
grant execute on function public.admin_update_delivery_settings(boolean, bigint, bigint, integer, text) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Distance and fee helpers
-- ---------------------------------------------------------------------
-- Inside Ethiopia (a generous box around the country)
create function private.valid_point(lat double precision, lng double precision)
returns boolean language sql immutable set search_path = ''
as $$ select lat is not null and lng is not null and lat between 3.0 and 15.5 and lng between 32.5 and 48.5; $$;

-- Straight-line distance in km (haversine)
create function private.distance_km(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable set search_path = ''
as $$
  select 2 * 6371 * asin(sqrt(
           power(sin(radians(lat2 - lat1) / 2), 2)
           + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)));
$$;

-- Fee = base + per km for every started km (at least 1 km)
create function private.delivery_fee(km double precision)
returns bigint language sql stable security definer set search_path = ''
as $$
  select s.delivery_base_fee_minor + s.delivery_per_km_minor * greatest(1, ceil(km - 0.0001))::bigint
    from public.platform_settings s where s.id;
$$;
revoke all on function private.delivery_fee(double precision) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Store pickup point (private: NOT on the public store page)
-- ---------------------------------------------------------------------
create table public.store_pickup_locations (
  store_id    uuid primary key references public.stores (id) on delete cascade,
  lat         double precision not null,
  lng         double precision not null,
  note        text check (char_length(note) <= 200),
  updated_at  timestamptz not null default now(),
  check (private.valid_point(lat, lng))
);
alter table public.store_pickup_locations enable row level security;
create policy "Owners and staff see pickup points" on public.store_pickup_locations
  for select to authenticated using (private.owns_store(store_id) or (select private.is_moderator()));
revoke all on public.store_pickup_locations from anon, authenticated;
grant select on public.store_pickup_locations to authenticated;

create function public.seller_set_pickup_location(lat double precision, lng double precision, note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  my_store uuid;
begin
  select s.id into my_store from public.stores s where s.owner_id = auth.uid();
  if my_store is null then raise exception 'NO_STORE' using errcode = 'check_violation'; end if;
  if not private.valid_point(lat, lng) then raise exception 'INVALID_LOCATION' using errcode = 'check_violation'; end if;
  note := nullif(btrim(coalesce(note, '')), '');
  if char_length(coalesce(note, '')) > 200 then raise exception 'NOTE_TOO_LONG' using errcode = 'check_violation'; end if;
  insert into public.store_pickup_locations (store_id, lat, lng, note) values (my_store, lat, lng, note)
  on conflict (store_id) do update set lat = excluded.lat, lng = excluded.lng, note = excluded.note, updated_at = now();
end;
$$;
revoke all on function public.seller_set_pickup_location(double precision, double precision, text) from public, anon;
grant execute on function public.seller_set_pickup_location(double precision, double precision, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Couriers
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('courier-id-cards', 'courier-id-cards', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
       ('courier-photos',   'courier-photos',   false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create table public.couriers (
  user_id                 uuid primary key references auth.users (id) on delete cascade,
  full_name               text not null check (char_length(full_name) between 3 and 80),
  phone                   text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  city                    text not null check (char_length(city) between 2 and 80),
  vehicle                 text not null check (vehicle in ('foot', 'bicycle', 'motorbike', 'car', 'other')),
  id_number               text not null check (id_number ~ '^[A-Za-z0-9-]{4,30}$'),
  id_card_path            text not null,
  photo_path              text not null,
  payout_method           text not null check (payout_method in ('telebirr', 'cbe', 'cbe_birr', 'awash', 'dashen', 'abyssinia',
                                                                 'coop', 'oromia', 'amhara', 'mpesa', 'other')),
  payout_provider_name    text check (char_length(payout_provider_name) <= 60),
  payout_account_name     text not null check (char_length(payout_account_name) between 2 and 80),
  payout_account_number   text not null check (payout_account_number ~ '^[0-9+][0-9 -]{3,39}$'),
  status                  text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'suspended')),
  review_note             text check (char_length(review_note) <= 1000),
  reviewed_by             uuid references auth.users (id) on delete set null,
  reviewed_at             timestamptz,
  rating_sum              integer not null default 0,
  rating_count            integer not null default 0,
  deliveries_done         integer not null default 0,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create index couriers_status_idx on public.couriers (status, created_at);
create trigger couriers_set_updated_at before update on public.couriers
  for each row execute function private.set_updated_at();

alter table public.couriers enable row level security;
create policy "Couriers see themselves; staff see all" on public.couriers
  for select to authenticated using (user_id = (select auth.uid()) or (select private.is_moderator()));
revoke all on public.couriers from anon, authenticated;
grant select on public.couriers to authenticated;

create function private.is_approved_courier(uid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.couriers c where c.user_id = uid and c.status = 'approved') and not private.is_suspended(uid); $$;
revoke all on function private.is_approved_courier(uuid) from public, anon, authenticated;

-- Apply (or send again after a rejection / while pending)
create function public.courier_apply(
  full_name text, phone text, city text, vehicle text, id_number text,
  id_card_path text, photo_path text,
  payout_method text, payout_account_name text, payout_account_number text, payout_provider_name text default null
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  me   uuid := auth.uid();
  cur  public.couriers%rowtype;
  dir  text := me::text || '/';
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if private.is_suspended(me) then raise exception 'ACCOUNT_SUSPENDED' using errcode = 'insufficient_privilege'; end if;
  if left(coalesce(id_card_path, ''), length(dir)) <> dir or left(coalesce(photo_path, ''), length(dir)) <> dir then
    raise exception 'INVALID_FILES' using errcode = 'check_violation';
  end if;
  select * into cur from public.couriers c where c.user_id = me for update;
  if found and cur.status in ('approved', 'suspended') then
    raise exception 'ALREADY_REVIEWED' using errcode = 'check_violation';
  end if;
  if payout_method is distinct from 'other' then payout_provider_name := null; end if;

  insert into public.couriers (user_id, full_name, phone, city, vehicle, id_number, id_card_path, photo_path,
                               payout_method, payout_provider_name, payout_account_name, payout_account_number, status)
  values (me, btrim(full_name), btrim(phone), btrim(city), vehicle, upper(btrim(id_number)), id_card_path, photo_path,
          payout_method, nullif(btrim(coalesce(payout_provider_name, '')), ''), btrim(payout_account_name),
          regexp_replace(btrim(payout_account_number), '\s+', ' ', 'g'), 'pending')
  on conflict (user_id) do update
     set full_name = excluded.full_name, phone = excluded.phone, city = excluded.city, vehicle = excluded.vehicle,
         id_number = excluded.id_number, id_card_path = excluded.id_card_path, photo_path = excluded.photo_path,
         payout_method = excluded.payout_method, payout_provider_name = excluded.payout_provider_name,
         payout_account_name = excluded.payout_account_name, payout_account_number = excluded.payout_account_number,
         status = 'pending', review_note = null, reviewed_by = null, reviewed_at = null;
  return 'pending';
exception
  when check_violation then
    if sqlerrm in ('INVALID_FILES', 'ALREADY_REVIEWED') then raise; end if;
    raise exception 'INVALID_APPLICATION' using errcode = 'check_violation';
end;
$$;

-- Approved couriers may change their tip account and phone
create function public.courier_update_contact(phone text, payout_method text, payout_account_name text, payout_account_number text, payout_provider_name text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if payout_method is distinct from 'other' then payout_provider_name := null; end if;
  update public.couriers c
     set phone = btrim(courier_update_contact.phone),
         payout_method = courier_update_contact.payout_method,
         payout_provider_name = nullif(btrim(coalesce(courier_update_contact.payout_provider_name, '')), ''),
         payout_account_name = btrim(courier_update_contact.payout_account_name),
         payout_account_number = regexp_replace(btrim(courier_update_contact.payout_account_number), '\s+', ' ', 'g')
   where c.user_id = auth.uid();
  if not found then raise exception 'NOT_A_COURIER' using errcode = 'no_data_found'; end if;
exception
  when check_violation then raise exception 'INVALID_APPLICATION' using errcode = 'check_violation';
end;
$$;

-- Staff decide: approve | reject | suspend | restore
create function public.staff_review_courier(target_user uuid, decision text, reason text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  why text;
  c   public.couriers%rowtype;
  new_status text;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  select * into c from public.couriers where user_id = target_user for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  if target_user = auth.uid() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;

  new_status := case
    when decision = 'approve' and c.status in ('pending', 'rejected') then 'approved'
    when decision = 'reject'  and c.status = 'pending' then 'rejected'
    when decision = 'suspend' and c.status = 'approved' then 'suspended'
    when decision = 'restore' and c.status = 'suspended' then 'approved'
  end;
  if new_status is null then raise exception 'INVALID_DECISION' using errcode = 'check_violation'; end if;

  update public.couriers
     set status = new_status, review_note = why, reviewed_by = auth.uid(), reviewed_at = now()
   where user_id = target_user;
  perform private.log_admin_action('courier_' || decision, 'courier', target_user, c.full_name, why);
  perform private.notify(target_user,
    case decision when 'approve' then 'courier_approved' when 'reject' then 'courier_rejected'
                  when 'suspend' then 'courier_suspended' else 'courier_restored' end,
    case decision when 'approve' then '🛵 You are now a verified Marzeneb courier'
                  when 'reject' then '📋 Your courier application was not approved'
                  when 'suspend' then '⛔ Your courier account was suspended'
                  else '✅ Your courier account is active again' end,
    why, '/courier');
  return new_status;
end;
$$;

revoke all on function public.courier_apply(text, text, text, text, text, text, text, text, text, text, text) from public, anon;
revoke all on function public.courier_update_contact(text, text, text, text, text) from public, anon;
revoke all on function public.staff_review_courier(uuid, text, text) from public, anon;
grant execute on function public.courier_apply(text, text, text, text, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.courier_update_contact(text, text, text, text, text) to authenticated;
grant execute on function public.staff_review_courier(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Deliveries
-- ---------------------------------------------------------------------
alter table public.orders
  add column delivery_method text not null default 'seller' check (delivery_method in ('seller', 'courier'));

create table public.deliveries (
  id                 uuid primary key default gen_random_uuid(),
  order_id           uuid not null references public.orders (id) on delete cascade,
  seller_order_id    uuid not null unique references public.seller_orders (id) on delete cascade,
  store_id           uuid not null references public.stores (id) on delete restrict,
  buyer_id           uuid not null references auth.users (id) on delete restrict,
  courier_id         uuid references auth.users (id) on delete set null,
  status             text not null default 'waiting_payment'
                       check (status in ('waiting_payment', 'open', 'accepted', 'picked_up', 'arrived', 'delivered', 'completed', 'cancelled')),
  pickup_lat         double precision not null,
  pickup_lng         double precision not null,
  drop_lat           double precision not null,
  drop_lng           double precision not null,
  distance_km        numeric(6, 1) not null,
  fee_minor          bigint not null check (fee_minor >= 0),
  opened_at          timestamptz,
  accepted_at        timestamptz,
  seller_handed_at   timestamptz,
  courier_picked_at  timestamptz,
  picked_up_at       timestamptz,
  arrived_at         timestamptz,
  delivered_at       timestamptz,
  fee_received_at    timestamptz,
  completed_at       timestamptz,
  cancelled_at       timestamptz,
  last_lat           double precision,
  last_lng           double precision,
  last_location_at   timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index deliveries_open_idx on public.deliveries (status, opened_at) where status = 'open';
create index deliveries_courier_idx on public.deliveries (courier_id, status);
create index deliveries_order_idx on public.deliveries (order_id);
create trigger deliveries_set_updated_at before update on public.deliveries
  for each row execute function private.set_updated_at();

alter table public.deliveries enable row level security;
create policy "People of the delivery and staff see it" on public.deliveries
  for select to authenticated using (
    buyer_id = (select auth.uid())
    or courier_id = (select auth.uid())
    or private.owns_store(store_id)
    or (select private.is_moderator()));
revoke all on public.deliveries from anon, authenticated;
grant select on public.deliveries to authenticated;

-- Photos: a courier's face photo is visible to the buyer and seller of an
-- order they carry. ID cards: only the courier and staff.
create function private.can_see_courier_photo(folder text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.deliveries d
     where d.courier_id::text = folder
       and d.status not in ('waiting_payment', 'open', 'cancelled')
       and (d.buyer_id = auth.uid() or private.owns_store(d.store_id)));
$$;
revoke all on function private.can_see_courier_photo(text) from public, anon;
grant execute on function private.can_see_courier_photo(text) to authenticated;

create policy "Couriers upload their own ID card and photo" on storage.objects for insert to authenticated
  with check (bucket_id in ('courier-id-cards', 'courier-photos') and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Courier and staff see ID cards" on storage.objects for select to authenticated
  using (bucket_id = 'courier-id-cards'
         and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_moderator())));
create policy "Courier, staff and their customers see courier photos" on storage.objects for select to authenticated
  using (bucket_id = 'courier-photos'
         and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_moderator())
              or private.can_see_courier_photo((storage.foldername(name))[1])));
create policy "Couriers and staff delete courier files" on storage.objects for delete to authenticated
  using (bucket_id in ('courier-id-cards', 'courier-photos')
         and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_moderator())));

-- Follow the seller part of the order
create function private.sync_delivery_with_order()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status is not distinct from old.status then return null; end if;
  if old.status = 'awaiting_payment' and new.status not in ('awaiting_payment', 'cancelled') then
    update public.deliveries set status = 'open', opened_at = now()
     where seller_order_id = new.id and status = 'waiting_payment';
  elsif new.status = 'cancelled' then
    update public.deliveries set status = 'cancelled', cancelled_at = now(), last_lat = null, last_lng = null
     where seller_order_id = new.id and status not in ('delivered', 'completed', 'cancelled');
  elsif new.status = 'completed' then
    update public.deliveries
       set status = case when fee_received_at is not null then 'completed' else 'delivered' end,
           delivered_at = now(),
           completed_at = case when fee_received_at is not null then now() end,
           last_lat = null, last_lng = null
     where seller_order_id = new.id and status in ('picked_up', 'arrived');
  end if;
  return null;
end;
$$;
create trigger seller_orders_sync_delivery after update of status on public.seller_orders
  for each row execute function private.sync_delivery_with_order();

-- Count finished deliveries
create function private.count_courier_delivery()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'completed' and old.status <> 'completed' and new.courier_id is not null then
    update public.couriers set deliveries_done = deliveries_done + 1 where user_id = new.courier_id;
  end if;
  return null;
end;
$$;
create trigger deliveries_count_done after update of status on public.deliveries
  for each row execute function private.count_courier_delivery();

-- Buyer at checkout: what would a courier cost for my cart?
create function public.estimate_courier_fees(drop_lat double precision, drop_lng double precision)
returns table (store_id uuid, store_name text, has_pickup boolean, distance_km numeric, fee_minor bigint, too_far boolean)
language sql stable security definer set search_path = ''
as $$
  with stores_in_cart as (
    select distinct l.store_id from public.cart_items c join public.listings l on l.id = c.listing_id
     where c.user_id = (select auth.uid()) and l.department = 'physical')
  select s.id, s.name, p.store_id is not null,
         case when p.store_id is null then null else round(private.distance_km(p.lat, p.lng, drop_lat, drop_lng)::numeric, 1) end,
         case when p.store_id is null then null else private.delivery_fee(private.distance_km(p.lat, p.lng, drop_lat, drop_lng)) end,
         coalesce(private.distance_km(p.lat, p.lng, drop_lat, drop_lng) > (select ps.delivery_max_km from public.platform_settings ps where ps.id), false)
    from stores_in_cart sc
    join public.stores s on s.id = sc.store_id
    left join public.store_pickup_locations p on p.store_id = s.id
   where private.valid_point(drop_lat, drop_lng);
$$;
revoke all on function public.estimate_courier_fees(double precision, double precision) from public, anon;
grant execute on function public.estimate_courier_fees(double precision, double precision) to authenticated;

-- Couriers: open jobs, nearest first. Areas are rounded (about 1 km) until accepted.
create function public.courier_open_jobs(near_lat double precision default null, near_lng double precision default null)
returns table (delivery_id uuid, store_name text, pickup_lat numeric, pickup_lng numeric, drop_city text,
               drop_lat numeric, drop_lng numeric, distance_km numeric, fee_minor bigint, item_count bigint,
               opened_at timestamptz, km_from_me numeric)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_approved_courier(auth.uid()) then
    raise exception 'NOT_A_COURIER' using errcode = 'insufficient_privilege';
  end if;
  return query
  select d.id, s.name, round(d.pickup_lat::numeric, 2), round(d.pickup_lng::numeric, 2), so.ship_city,
         round(d.drop_lat::numeric, 2), round(d.drop_lng::numeric, 2), d.distance_km, d.fee_minor,
         (select coalesce(sum(oi.quantity), 0) from public.order_items oi where oi.seller_order_id = so.id)::bigint,
         d.opened_at,
         case when private.valid_point(near_lat, near_lng)
              then round(private.distance_km(near_lat, near_lng, d.pickup_lat, d.pickup_lng)::numeric, 1) end
    from public.deliveries d
    join public.seller_orders so on so.id = d.seller_order_id
    join public.stores s on s.id = d.store_id
   where d.status = 'open'
     and d.buyer_id <> auth.uid()
     and s.owner_id <> auth.uid()
   order by case when private.valid_point(near_lat, near_lng)
                 then private.distance_km(near_lat, near_lng, d.pickup_lat, d.pickup_lng) end nulls last,
            d.opened_at
   limit 50;
end;
$$;

-- The assigned courier: who to call and where to go
create function public.courier_job_contacts(target_delivery uuid)
returns table (store_name text, seller_phone text, pickup_note text, buyer_name text, buyer_phone text,
               ship_city text, ship_address text, buyer_note text, order_number text)
language sql stable security definer set search_path = ''
as $$
  select s.name, p.phone, pl.note, so.contact_name, so.contact_phone, so.ship_city, so.ship_address, so.buyer_note, so.order_number
    from public.deliveries d
    join public.seller_orders so on so.id = d.seller_order_id
    join public.stores s on s.id = d.store_id
    left join public.profiles p on p.id = s.owner_id
    left join public.store_pickup_locations pl on pl.store_id = s.id
   where d.id = target_delivery
     and d.courier_id = (select auth.uid())
     and d.status in ('accepted', 'picked_up', 'arrived', 'delivered');
$$;

-- Buyer and seller of the order (and staff): the courier's card
create function public.delivery_courier_card(target_delivery uuid)
returns table (courier_id uuid, full_name text, phone text, city text, vehicle text, id_last4 text, photo_path text,
               rating_sum integer, rating_count integer, deliveries_done integer,
               payout_method text, payout_provider_name text, payout_account_name text, payout_account_number text)
language sql stable security definer set search_path = ''
as $$
  select c.user_id, c.full_name, c.phone, c.city, c.vehicle, right(c.id_number, 4), c.photo_path,
         c.rating_sum, c.rating_count, c.deliveries_done,
         c.payout_method, c.payout_provider_name, c.payout_account_name, c.payout_account_number
    from public.deliveries d
    join public.couriers c on c.user_id = d.courier_id
   where d.id = target_delivery
     and d.status not in ('waiting_payment', 'open', 'cancelled')
     and (d.buyer_id = (select auth.uid()) or private.owns_store(d.store_id) or (select private.is_moderator()));
$$;

revoke all on function public.courier_open_jobs(double precision, double precision) from public, anon;
revoke all on function public.courier_job_contacts(uuid) from public, anon;
revoke all on function public.delivery_courier_card(uuid) from public, anon;
grant execute on function public.courier_open_jobs(double precision, double precision) to authenticated;
grant execute on function public.courier_job_contacts(uuid) to authenticated;
grant execute on function public.delivery_courier_card(uuid) to authenticated;

-- Small helper: lock a delivery and check who is acting
create function private.lock_delivery(target uuid)
returns public.deliveries
language plpgsql security definer set search_path = ''
as $$
declare d public.deliveries%rowtype;
begin
  select * into d from public.deliveries where id = target for update;
  if not found then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  return d;
end;
$$;
revoke all on function private.lock_delivery(uuid) from public, anon, authenticated;

-- Courier takes a job (first one wins)
create function public.courier_accept_job(target_delivery uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  d      public.deliveries%rowtype;
  seller uuid;
  num    text;
begin
  if not private.is_approved_courier(auth.uid()) then raise exception 'NOT_A_COURIER' using errcode = 'insufficient_privilege'; end if;
  d := private.lock_delivery(target_delivery);
  select s.owner_id into seller from public.stores s where s.id = d.store_id;
  if d.buyer_id = auth.uid() or seller = auth.uid() then raise exception 'OWN_ORDER' using errcode = 'check_violation'; end if;
  if d.status <> 'open' then raise exception 'JOB_TAKEN' using errcode = 'check_violation'; end if;
  if (select count(*) from public.deliveries x where x.courier_id = auth.uid() and x.status in ('accepted', 'picked_up', 'arrived')) >= 3 then
    raise exception 'TOO_MANY_JOBS' using errcode = 'check_violation';
  end if;
  update public.deliveries set status = 'accepted', courier_id = auth.uid(), accepted_at = now() where id = d.id;
  select so.order_number into num from public.seller_orders so where so.id = d.seller_order_id;
  perform private.notify(d.buyer_id, 'delivery_accepted', '🛵 A courier is on the way',
    'A verified courier accepted the delivery of ' || num || ' and is going to the seller.', '/orders/' || d.order_id);
  perform private.notify(seller, 'delivery_accepted', '🛵 A courier is coming to pick up ' || num,
    'Prepare the package and hand it over when the courier arrives.', '/seller/orders/' || d.seller_order_id);
  return 'accepted';
end;
$$;

-- Courier gives the job back before pickup
create function public.courier_release_job(target_delivery uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare d public.deliveries%rowtype;
begin
  d := private.lock_delivery(target_delivery);
  if d.courier_id is distinct from auth.uid() then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if d.status <> 'accepted' or d.courier_picked_at is not null or d.seller_handed_at is not null then
    raise exception 'TOO_LATE' using errcode = 'check_violation';
  end if;
  update public.deliveries
     set status = 'open', courier_id = null, accepted_at = null, last_lat = null, last_lng = null, last_location_at = null
   where id = d.id;
  return 'open';
end;
$$;

-- Pickup needs BOTH: the seller hands over and the courier confirms receiving
create function private.finish_pickup_if_both(target uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  d   public.deliveries%rowtype;
begin
  select * into d from public.deliveries where id = target;
  if d.status = 'accepted' and d.seller_handed_at is not null and d.courier_picked_at is not null then
    update public.deliveries set status = 'picked_up', picked_up_at = now() where id = d.id;
    perform set_config('marzeneb.actor', 'system', true);
    update public.seller_orders set status = 'shipped', shipped_at = now(),
           tracking_note = coalesce(tracking_note, 'Marzeneb courier')
     where id = d.seller_order_id and status in ('paid', 'processing');
    -- (the buyer gets the usual "your order is on its way" notification)
  end if;
end;
$$;
revoke all on function private.finish_pickup_if_both(uuid) from public, anon, authenticated;

create function public.seller_hand_over(target_delivery uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare d public.deliveries%rowtype;
begin
  d := private.lock_delivery(target_delivery);
  if not private.owns_store(d.store_id) then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if d.status <> 'accepted' then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  update public.deliveries set seller_handed_at = coalesce(seller_handed_at, now()) where id = d.id;
  perform private.finish_pickup_if_both(d.id);
  return (select status from public.deliveries where id = d.id);
end;
$$;

create function public.courier_confirm_pickup(target_delivery uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare d public.deliveries%rowtype;
begin
  d := private.lock_delivery(target_delivery);
  if d.courier_id is distinct from auth.uid() then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if d.status <> 'accepted' then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  update public.deliveries set courier_picked_at = coalesce(courier_picked_at, now()) where id = d.id;
  perform private.finish_pickup_if_both(d.id);
  return (select status from public.deliveries where id = d.id);
end;
$$;

create function public.courier_mark_arrived(target_delivery uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  d   public.deliveries%rowtype;
  num text;
begin
  d := private.lock_delivery(target_delivery);
  if d.courier_id is distinct from auth.uid() then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if d.status <> 'picked_up' then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  update public.deliveries set status = 'arrived', arrived_at = now() where id = d.id;
  select so.order_number into num from public.seller_orders so where so.id = d.seller_order_id;
  perform private.notify(d.buyer_id, 'delivery_arrived', '📍 Your courier has arrived',
    'Meet the courier for ' || num || ', pay the delivery fee of ' || to_char(d.fee_minor / 100.0, 'FM999,999,990.00')
      || ' ETB, then tap "I received the order".', '/orders/' || d.order_id);
  return 'arrived';
end;
$$;

-- Buyer: "I received the order" → the seller part is completed (the trigger updates the delivery)
create function public.buyer_confirm_delivery(target_delivery uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare d public.deliveries%rowtype;
begin
  d := private.lock_delivery(target_delivery);
  if d.buyer_id is distinct from auth.uid() then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if d.status not in ('picked_up', 'arrived') then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  perform set_config('marzeneb.actor', 'buyer', true);
  perform set_config('marzeneb.note', 'Received from the courier', true);
  update public.seller_orders
     set status = 'completed', completed_at = now(), delivered_at = coalesce(delivered_at, now())
   where id = d.seller_order_id;
  if d.courier_id is not null then
    perform private.notify(d.courier_id, 'delivery_confirmed', '✅ The buyer received the order',
      'Delivery confirmed. Tap "Delivery fee received" once you have the money.', '/courier/jobs/' || d.id);
  end if;
  return (select status from public.deliveries where id = d.id);
end;
$$;

-- Courier: "delivery fee received"
create function public.courier_confirm_fee(target_delivery uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare d public.deliveries%rowtype;
begin
  d := private.lock_delivery(target_delivery);
  if d.courier_id is distinct from auth.uid() then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if d.status not in ('arrived', 'delivered') or d.fee_received_at is not null then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  update public.deliveries
     set fee_received_at = now(),
         status = case when status = 'delivered' then 'completed' else status end,
         completed_at = case when status = 'delivered' then now() else completed_at end
   where id = d.id;
  return (select status from public.deliveries where id = d.id);
end;
$$;

-- Live location (only while the delivery is active, at most every 10 seconds)
create function public.courier_update_location(target_delivery uuid, lat double precision, lng double precision)
returns text
language plpgsql security definer set search_path = ''
as $$
declare d public.deliveries%rowtype;
begin
  select * into d from public.deliveries where id = target_delivery;
  if not found or d.courier_id is distinct from auth.uid() then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if d.status not in ('accepted', 'picked_up', 'arrived') then return 'stopped'; end if;
  if not private.valid_point(lat, lng) then raise exception 'INVALID_LOCATION' using errcode = 'check_violation'; end if;
  if d.last_location_at > now() - interval '10 seconds' then return 'too_soon'; end if;
  update public.deliveries set last_lat = lat, last_lng = lng, last_location_at = now() where id = d.id;
  return 'saved';
end;
$$;

-- Staff: take the job away from a courier before pickup and list it again
create function public.staff_reopen_delivery(target_delivery uuid, reason text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  d   public.deliveries%rowtype;
  why text;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  d := private.lock_delivery(target_delivery);
  if d.status <> 'accepted' then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  update public.deliveries
     set status = 'open', courier_id = null, accepted_at = null, seller_handed_at = null, courier_picked_at = null,
         last_lat = null, last_lng = null, last_location_at = null
   where id = d.id;
  perform private.log_admin_action('delivery_reopened', 'delivery', d.id, 'Delivery ' || d.id, why);
  if d.courier_id is not null then
    perform private.notify(d.courier_id, 'delivery_reopened', '↩️ A delivery was taken back', why, '/courier');
  end if;
  return 'open';
end;
$$;

revoke all on function public.courier_accept_job(uuid) from public, anon;
revoke all on function public.courier_release_job(uuid) from public, anon;
revoke all on function public.seller_hand_over(uuid) from public, anon;
revoke all on function public.courier_confirm_pickup(uuid) from public, anon;
revoke all on function public.courier_mark_arrived(uuid) from public, anon;
revoke all on function public.buyer_confirm_delivery(uuid) from public, anon;
revoke all on function public.courier_confirm_fee(uuid) from public, anon;
revoke all on function public.courier_update_location(uuid, double precision, double precision) from public, anon;
revoke all on function public.staff_reopen_delivery(uuid, text) from public, anon;
grant execute on function public.courier_accept_job(uuid) to authenticated;
grant execute on function public.courier_release_job(uuid) to authenticated;
grant execute on function public.seller_hand_over(uuid) to authenticated;
grant execute on function public.courier_confirm_pickup(uuid) to authenticated;
grant execute on function public.courier_mark_arrived(uuid) to authenticated;
grant execute on function public.buyer_confirm_delivery(uuid) to authenticated;
grant execute on function public.courier_confirm_fee(uuid) to authenticated;
grant execute on function public.courier_update_location(uuid, double precision, double precision) to authenticated;
grant execute on function public.staff_reopen_delivery(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Ratings and tips (tips are sent directly to the courier's account)
-- ---------------------------------------------------------------------
create table public.courier_ratings (
  id           uuid primary key default gen_random_uuid(),
  delivery_id  uuid not null references public.deliveries (id) on delete cascade,
  courier_id   uuid not null references auth.users (id) on delete cascade,
  rater_id     uuid not null references auth.users (id) on delete cascade,
  rater_role   text not null check (rater_role in ('buyer', 'seller')),
  stars        smallint not null check (stars between 1 and 5),
  comment      text check (char_length(comment) <= 500),
  tip_minor    bigint not null default 0 check (tip_minor between 0 and 1000000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (delivery_id, rater_role)
);
create index courier_ratings_courier_idx on public.courier_ratings (courier_id, created_at desc);
alter table public.courier_ratings enable row level security;
create policy "Rater, courier and staff see ratings" on public.courier_ratings for select to authenticated
  using (rater_id = (select auth.uid()) or courier_id = (select auth.uid()) or (select private.is_moderator()));
revoke all on public.courier_ratings from anon, authenticated;
grant select on public.courier_ratings to authenticated;

create function public.rate_courier(target_delivery uuid, stars integer, comment text default null, tip_minor bigint default 0)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  d      public.deliveries%rowtype;
  role   text;
  old    public.courier_ratings%rowtype;
  msg    text := nullif(btrim(coalesce(comment, '')), '');
  tip    bigint := coalesce(tip_minor, 0);
begin
  select * into d from public.deliveries where id = target_delivery;
  if not found then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  role := case when d.buyer_id = auth.uid() then 'buyer' when private.owns_store(d.store_id) then 'seller' end;
  if role is null then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if d.status not in ('delivered', 'completed') or d.courier_id is null then raise exception 'NOT_DELIVERED' using errcode = 'check_violation'; end if;
  if stars is null or stars not between 1 and 5 then raise exception 'INVALID_RATING' using errcode = 'check_violation'; end if;
  if char_length(coalesce(msg, '')) > 500 then raise exception 'COMMENT_TOO_LONG' using errcode = 'check_violation'; end if;
  if tip not between 0 and 1000000 then raise exception 'INVALID_TIP' using errcode = 'check_violation'; end if;

  select * into old from public.courier_ratings r where r.delivery_id = d.id and r.rater_role = role for update;
  if found then
    update public.courier_ratings set stars = rate_courier.stars, comment = msg, tip_minor = tip, updated_at = now() where id = old.id;
    update public.couriers set rating_sum = rating_sum - old.stars + rate_courier.stars where user_id = d.courier_id;
  else
    insert into public.courier_ratings (delivery_id, courier_id, rater_id, rater_role, stars, comment, tip_minor)
    values (d.id, d.courier_id, auth.uid(), role, rate_courier.stars, msg, tip);
    update public.couriers set rating_sum = rating_sum + rate_courier.stars, rating_count = rating_count + 1 where user_id = d.courier_id;
  end if;

  if old.id is null or tip > coalesce(old.tip_minor, 0) then
    perform private.notify(d.courier_id, 'courier_rated', '⭐ New ' || rate_courier.stars || '-star rating',
      'The ' || role || ' rated your delivery' ||
      case when tip > 0 then ' and says they sent you a tip of ' || to_char(tip / 100.0, 'FM999,999,990.00') || ' ETB. Check your account.' else '.' end,
      '/courier');
  end if;
  return 'saved';
end;
$$;
revoke all on function public.rate_courier(uuid, integer, text, bigint) from public, anon;
grant execute on function public.rate_courier(uuid, integer, text, bigint) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Seller status updates: a courier order is shipped by the courier
-- (replaces the version from migration 0008)
-- ---------------------------------------------------------------------
create or replace function public.seller_update_order_status(
  target_order uuid,
  next_status  text,
  update_note  text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  so           record;
  has_physical boolean;
  allowed      text[];
begin
  select * into so from public.seller_orders where id = target_order for update;
  if not found or not private.owns_store(so.store_id) then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'no_data_found';
  end if;

  update_note := nullif(trim(update_note), '');
  if char_length(coalesce(update_note, '')) > 200 then
    raise exception 'NOTE_TOO_LONG' using errcode = 'check_violation';
  end if;

  select exists (select 1 from public.order_items where seller_order_id = so.id and department = 'physical')
    into has_physical;

  -- A Marzeneb courier carries this order: the seller only prepares it;
  -- pickup and delivery are recorded by the courier and the buyer.
  if exists (select 1 from public.deliveries d where d.seller_order_id = so.id and d.status <> 'cancelled') then
    if so.status::text = 'paid' and next_status = 'processing' then
      allowed := array['processing'];
    else
      raise exception 'COURIER_DELIVERY:%->%', so.status, next_status using errcode = 'check_violation';
    end if;
  else
  allowed := case so.status::text
    when 'paid'       then case when has_physical then array['processing', 'shipped'] else array['processing', 'delivered'] end
    when 'processing' then case when has_physical then array['shipped'] else array['delivered'] end
    when 'shipped'    then array['delivered']
    else array[]::text[]
  end;
  end if;

  if not (next_status = any (allowed)) then
    raise exception 'INVALID_TRANSITION:%->%', so.status, next_status using errcode = 'check_violation';
  end if;

  perform set_config('marzeneb.actor', 'seller', true);
  perform set_config('marzeneb.note', coalesce(update_note, ''), true);

  update public.seller_orders
     set status        = next_status::public.seller_order_status,
         tracking_note = case when next_status = 'shipped' then coalesce(update_note, tracking_note) else tracking_note end,
         shipped_at    = case when next_status = 'shipped' then now() else shipped_at end,
         delivered_at  = case when next_status = 'delivered' then now() else delivered_at end
   where id = so.id;

  return next_status;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Checkout: optional courier delivery (replaces the version from 0023)
-- ---------------------------------------------------------------------
drop function public.place_order(text, text, text, text, text, text, uuid);

create function public.place_order(
  contact_name  text,
  contact_phone text,
  ship_city     text default null,
  ship_address  text default null,
  buyer_note    text default null,
  coupon_code   text default null,
  use_voucher   uuid default null,
  want_courier  boolean default false,
  drop_lat      double precision default null,
  drop_lng      double precision default null
)
returns table (order_id uuid, payment_id uuid, order_number text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer        uuid := auth.uid();
  new_order    uuid;
  new_payment  uuid;
  new_number   text;
  total        bigint := 0;
  needs_ship   boolean := false;
  item         record;
  so_id        uuid;
  entered_code text := upper(btrim(coalesce(coupon_code, '')));
  cp           public.coupons%rowtype;
  problem      text;
  first_problem text;
  discount     bigint;
  total_discount bigint := 0;
  coupon_used  boolean := false;
  v            public.vouchers%rowtype;
  v_discount   bigint := 0;
  cfg          public.platform_settings%rowtype;
  fee          bigint := 0;
  part         record;
  km           double precision;
  pick         public.store_pickup_locations%rowtype;
begin
  if buyer is null then
    raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege';
  end if;

  perform private.expire_stale_orders();
  select * into cfg from public.platform_settings where id;

  -- Validate contact details
  contact_name  := nullif(trim(contact_name), '');
  contact_phone := nullif(trim(contact_phone), '');
  ship_city     := nullif(trim(ship_city), '');
  ship_address  := nullif(trim(ship_address), '');
  buyer_note    := nullif(trim(buyer_note), '');
  if contact_name is null or char_length(contact_name) not between 2 and 80 then
    raise exception 'INVALID_NAME' using errcode = 'check_violation';
  end if;
  if contact_phone is null or contact_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'INVALID_PHONE' using errcode = 'check_violation';
  end if;
  if char_length(coalesce(ship_city, '')) > 80 or char_length(coalesce(ship_address, '')) > 200
     or char_length(coalesce(buyer_note, '')) > 300 then
    raise exception 'TEXT_TOO_LONG' using errcode = 'check_violation';
  end if;

  if not exists (select 1 from public.cart_items where user_id = buyer) then
    raise exception 'CART_EMPTY' using errcode = 'check_violation';
  end if;

  -- Lock every listing in the cart (prevents two buyers taking the last item)
  for item in
    select c.quantity, l.id, l.title, l.department, l.price_minor, l.currency, l.status,
           l.stock_quantity, l.store_id, s.owner_id, s.status as store_status, s.name as store_name
      from public.cart_items c
      join public.listings l on l.id = c.listing_id
      join public.stores s on s.id = l.store_id
     where c.user_id = buyer
     order by l.id
       for update of l
  loop
    if item.status <> 'active' or item.store_status <> 'active' then
      raise exception 'ITEM_UNAVAILABLE:%', item.title using errcode = 'check_violation';
    end if;
    if item.owner_id = buyer then
      raise exception 'OWN_LISTING:%', item.title using errcode = 'check_violation';
    end if;
    if item.currency <> 'ETB' then
      raise exception 'CURRENCY_NOT_SUPPORTED' using errcode = 'check_violation';
    end if;
    -- "Pay each other" mode: every seller needs at least one payment account
    if cfg.payment_mode = 'direct'
       and not exists (select 1 from public.seller_payment_accounts a where a.store_id = item.store_id) then
      raise exception 'SELLER_NO_PAYMENT_ACCOUNT:%', item.store_name using errcode = 'check_violation';
    end if;
    if item.department = 'physical' then
      needs_ship := true;
      if item.stock_quantity < item.quantity then
        raise exception 'OUT_OF_STOCK:%', item.title using errcode = 'check_violation';
      end if;
    end if;
  end loop;

  if needs_ship and (ship_city is null or ship_address is null) then
    raise exception 'ADDRESS_REQUIRED' using errcode = 'check_violation';
  end if;
  -- Courier delivery: needs the feature on and a delivery pin in Ethiopia
  want_courier := coalesce(want_courier, false) and needs_ship;
  if want_courier then
    if not cfg.delivery_enabled then
      raise exception 'DELIVERY_NOT_AVAILABLE' using errcode = 'check_violation';
    end if;
    if not private.valid_point(drop_lat, drop_lng) then
      raise exception 'INVALID_DROP_LOCATION' using errcode = 'check_violation';
    end if;
  end if;
  if cfg.payment_mode = 'direct' and use_voucher is not null then
    raise exception 'VOUCHER_NOT_IN_DIRECT_MODE' using errcode = 'check_violation';
  end if;
  if entered_code <> '' and entered_code !~ '^[A-Z0-9]{4,20}$' then
    raise exception 'COUPON_NOT_FOUND' using errcode = 'check_violation';
  end if;

  -- Parent order
  new_number := 'MZ-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
  insert into public.orders (order_number, buyer_id, total_minor, contact_name, contact_phone, ship_city, ship_address, buyer_note,
                             payment_mode, expires_at)
  values (new_number, buyer, 0, contact_name, contact_phone, ship_city, ship_address, buyer_note,
          cfg.payment_mode,
          case when cfg.payment_mode = 'direct' then now() + interval '24 hours' else now() + interval '30 minutes' end)
  returning id into new_order;

  -- One seller order per store, items with price snapshots
  for item in
    select l.store_id,
           sum(l.price_minor * c.quantity)::bigint as subtotal
      from public.cart_items c join public.listings l on l.id = c.listing_id
     where c.user_id = buyer
     group by l.store_id
  loop
    insert into public.seller_orders (order_id, store_id, subtotal_minor, contact_name, contact_phone, ship_city, ship_address, buyer_note,
                                      commission_bps, direct_status)
    values (new_order, item.store_id, item.subtotal, contact_name, contact_phone, ship_city, ship_address, buyer_note,
            case when cfg.payment_mode = 'platform' then cfg.commission_bps else 0 end,
            case when cfg.payment_mode = 'direct' then 'awaiting' end)
    returning id into so_id;

    insert into public.order_items (order_id, seller_order_id, listing_id, title, department, unit_price_minor, quantity, line_total_minor)
    select new_order, so_id, l.id, l.title, l.department, l.price_minor, c.quantity, l.price_minor * c.quantity
      from public.cart_items c join public.listings l on l.id = c.listing_id
     where c.user_id = buyer and l.store_id = item.store_id;

    -- Discount code: only applies to the store that created it
    discount := 0;
    if entered_code <> '' then
      select * into cp from public.coupons c
       where c.store_id = item.store_id and c.code = entered_code
         for update;
      if found then
        problem := private.coupon_problem(cp, buyer, item.subtotal);
        if problem is null then
          discount := private.coupon_discount(cp, item.subtotal);
          update public.seller_orders set discount_minor = discount, coupon_code = cp.code where id = so_id;
          insert into public.coupon_redemptions (coupon_id, buyer_id, order_id, seller_order_id, discount_minor)
          values (cp.id, buyer, new_order, so_id, discount);
          coupon_used := true;
        else
          first_problem := coalesce(first_problem, problem);
        end if;
      end if;
    end if;

    total := total + item.subtotal - discount;
    total_discount := total_discount + discount;
  end loop;

  -- A code was entered but could not be used anywhere → stop (nothing is saved)
  if entered_code <> '' and not coupon_used then
    raise exception '%', coalesce(first_problem, 'COUPON_NOT_FOUND') using errcode = 'check_violation';
  end if;

  -- Marzeneb reward (paid by Marzeneb, not by the sellers)
  if use_voucher is not null then
    select * into v from public.vouchers where id = use_voucher and user_id = buyer for update;
    if not found or v.status <> 'available' or v.expires_at <= now() then
      raise exception 'VOUCHER_NOT_AVAILABLE' using errcode = 'check_violation';
    end if;
    if total < v.min_order_minor then
      raise exception 'VOUCHER_MIN_ORDER:%', v.min_order_minor using errcode = 'check_violation';
    end if;
    v_discount := greatest(0, least(v.amount_minor, total - 100));   -- at least 1 birr stays to pay
    total := total - v_discount;
    update public.vouchers set status = 'reserved', order_id = new_order where id = v.id;
  end if;

  -- Courier deliveries: one per seller with physical items. The fee is paid
  -- by the buyer to the courier on arrival (not part of the order total).
  if want_courier then
    update public.orders set delivery_method = 'courier' where id = new_order;
    for part in
      select so.id, so.store_id, st.name as store_name
        from public.seller_orders so join public.stores st on st.id = so.store_id
       where so.order_id = new_order
         and exists (select 1 from public.order_items oi where oi.seller_order_id = so.id and oi.department = 'physical')
    loop
      select * into pick from public.store_pickup_locations p where p.store_id = part.store_id;
      if not found then
        raise exception 'STORE_NO_PICKUP:%', part.store_name using errcode = 'check_violation';
      end if;
      km := private.distance_km(pick.lat, pick.lng, drop_lat, drop_lng);
      if km > cfg.delivery_max_km then
        raise exception 'TOO_FAR:%', part.store_name using errcode = 'check_violation';
      end if;
      insert into public.deliveries (order_id, seller_order_id, store_id, buyer_id, pickup_lat, pickup_lng, drop_lat, drop_lng, distance_km, fee_minor)
      values (new_order, part.id, part.store_id, buyer, pick.lat, pick.lng, drop_lat, drop_lng,
              round(km::numeric, 1), private.delivery_fee(km));
    end loop;
  end if;

  -- Commission: a share of what each seller receives (only when buyers pay through Marzeneb)
  update public.seller_orders so
     set commission_minor = ((so.subtotal_minor - so.discount_minor) * so.commission_bps + 5000) / 10000
   where so.order_id = new_order;

  -- Service fee paid by the buyer (only when buyers pay through Marzeneb)
  if cfg.payment_mode = 'platform' then
    fee := (total * cfg.service_fee_bps + 5000) / 10000 + cfg.service_fee_fixed_minor;
    total := total + fee;
  end if;

  update public.orders
     set total_minor = total, discount_minor = total_discount, voucher_discount_minor = v_discount, service_fee_minor = fee
   where id = new_order;

  -- Reserve stock
  update public.listings l
     set stock_quantity = l.stock_quantity - c.quantity
    from public.cart_items c
   where c.user_id = buyer and c.listing_id = l.id and l.department = 'physical';

  -- Empty the cart
  delete from public.cart_items where user_id = buyer;

  -- Start the (mock) payment — only when buyers pay through Marzeneb.
  -- In "pay each other" mode there is no payment here: the buyer pays each seller.
  if cfg.payment_mode = 'platform' then
    insert into public.payments (order_id, provider, provider_reference, amount_minor)
    values (new_order, 'mock', 'mock_' || replace(gen_random_uuid()::text, '-', ''), total)
    returning id into new_payment;
  end if;

  return query select new_order, new_payment, new_number;
end;
$$;

revoke all on function public.place_order(text, text, text, text, text, text, uuid, boolean, double precision, double precision) from public, anon;
grant execute on function public.place_order(text, text, text, text, text, text, uuid, boolean, double precision, double precision) to authenticated;
