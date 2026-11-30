-- =====================================================================
-- MERKEB — Migration 0014: seller discount codes (coupons)
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0013.
--
--  • Sellers create codes for THEIR store (percent or fixed amount off).
--  • Buyers type a code at checkout. The DATABASE checks it and
--    calculates the discount — the browser can never choose the price.
--  • Limits: total uses, uses per buyer, minimum order, start/end dates.
--  • Unpaid orders that expire or are cancelled give the use back.
-- =====================================================================

create table public.coupons (
  id                  uuid primary key default gen_random_uuid(),
  store_id            uuid not null references public.stores (id) on delete cascade,
  code                text not null check (code ~ '^[A-Z0-9]{4,20}$'),
  kind                text not null check (kind in ('percent', 'fixed')),
  percent_off         smallint,
  amount_off_minor    bigint,
  min_subtotal_minor  bigint not null default 0 check (min_subtotal_minor between 0 and 100000000),
  starts_at           timestamptz not null default now(),
  ends_at             timestamptz,
  max_uses            integer check (max_uses is null or max_uses between 1 and 100000),
  max_uses_per_buyer  smallint not null default 1 check (max_uses_per_buyer between 1 and 10),
  times_used          integer not null default 0 check (times_used >= 0),
  is_active           boolean not null default true,
  created_at          timestamptz not null default now(),
  unique (store_id, code),
  check (
    (kind = 'percent' and percent_off between 1 and 90 and amount_off_minor is null)
    or (kind = 'fixed' and amount_off_minor between 100 and 100000000 and percent_off is null)
  ),
  check (ends_at is null or ends_at > starts_at)
);

create table public.coupon_redemptions (
  id               uuid primary key default gen_random_uuid(),
  coupon_id        uuid not null references public.coupons (id) on delete cascade,
  buyer_id         uuid not null references auth.users (id) on delete cascade,
  order_id         uuid not null references public.orders (id) on delete cascade,
  seller_order_id  uuid not null references public.seller_orders (id) on delete cascade,
  discount_minor   bigint not null check (discount_minor > 0),
  status           text not null default 'reserved' check (status in ('reserved', 'used', 'released')),
  created_at       timestamptz not null default now()
);
create index coupon_redemptions_coupon_buyer_idx on public.coupon_redemptions (coupon_id, buyer_id);
create index coupon_redemptions_order_idx on public.coupon_redemptions (order_id);

-- Discount saved on the orders (item subtotals stay unchanged)
alter table public.orders add column discount_minor bigint not null default 0 check (discount_minor >= 0);
alter table public.seller_orders add column discount_minor bigint not null default 0;
alter table public.seller_orders add column coupon_code text;
alter table public.seller_orders add constraint seller_orders_discount_check
  check (discount_minor between 0 and subtotal_minor);

-- ---------------------------------------------------------------------
-- Security
-- ---------------------------------------------------------------------
alter table public.coupons enable row level security;
alter table public.coupon_redemptions enable row level security;   -- internal: no access at all

create policy "Sellers see their own store's coupons"
  on public.coupons for select to authenticated
  using ((select private.owns_store(store_id)));
create policy "Sellers create coupons for their own store"
  on public.coupons for insert to authenticated
  with check ((select private.owns_store(store_id)));
create policy "Sellers update their own store's coupons"
  on public.coupons for update to authenticated
  using ((select private.owns_store(store_id)))
  with check ((select private.owns_store(store_id)));

grant select on public.coupons to authenticated;
-- Only these columns can be written. times_used is managed by the database.
grant insert (store_id, code, kind, percent_off, amount_off_minor, min_subtotal_minor, starts_at, ends_at, max_uses, max_uses_per_buyer)
  on public.coupons to authenticated;
grant update (is_active, ends_at, max_uses) on public.coupons to authenticated;
-- No delete: codes stay for the order history. Sellers switch them off instead.

-- Max 100 codes per store
create function private.check_coupon_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.coupons where store_id = new.store_id) >= 100 then
    raise exception 'TOO_MANY_COUPONS';
  end if;
  return new;
end;
$$;
create trigger coupons_limit before insert on public.coupons
  for each row execute function private.check_coupon_limit();

-- ---------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------
-- How much a valid coupon takes off this store's subtotal.
-- At least 1 birr (100 santim) always stays to pay, so a payment is never 0.
create function private.coupon_discount(cp public.coupons, subtotal bigint)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select greatest(0, least(subtotal - 100,
    case when cp.kind = 'percent' then (subtotal * cp.percent_off) / 100
         else cp.amount_off_minor end));
$$;

-- Why a coupon can't be used right now (null = it can be used)
create function private.coupon_problem(cp public.coupons, buyer uuid, subtotal bigint)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not cp.is_active then return 'COUPON_INACTIVE'; end if;
  if cp.starts_at > now() then return 'COUPON_NOT_STARTED'; end if;
  if cp.ends_at is not null and cp.ends_at <= now() then return 'COUPON_EXPIRED'; end if;
  if cp.max_uses is not null and cp.times_used >= cp.max_uses then return 'COUPON_USED_UP'; end if;
  if (select count(*) from public.coupon_redemptions r
       where r.coupon_id = cp.id and r.buyer_id = buyer and r.status <> 'released') >= cp.max_uses_per_buyer then
    return 'COUPON_ALREADY_USED';
  end if;
  if subtotal < cp.min_subtotal_minor then return 'COUPON_MIN_SUBTOTAL:' || cp.min_subtotal_minor; end if;
  return null;
end;
$$;

-- Keep times_used up to date
create function private.track_coupon_use()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.coupons set times_used = times_used + 1 where id = new.coupon_id;
  elsif new.status = 'released' and old.status <> 'released' then
    update public.coupons set times_used = greatest(0, times_used - 1) where id = new.coupon_id;
  end if;
  return null;
end;
$$;
create trigger coupon_redemptions_track after insert or update of status on public.coupon_redemptions
  for each row execute function private.track_coupon_use();

-- Paid order → use is final. Cancelled/expired order → use is given back.
create function private.settle_coupon_redemptions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'paid' and old.status <> 'paid' then
    update public.coupon_redemptions set status = 'used' where order_id = new.id and status = 'reserved';
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.coupon_redemptions set status = 'released' where order_id = new.id and status = 'reserved';
  end if;
  return null;
end;
$$;
create trigger orders_settle_coupons after update of status on public.orders
  for each row execute function private.settle_coupon_redemptions();

-- ---------------------------------------------------------------------
-- Checkout preview: what would this code take off MY current cart?
-- ---------------------------------------------------------------------
create function public.preview_coupon(coupon_code text)
returns table (store_id uuid, store_name text, subtotal_minor bigint, discount_minor bigint, problem text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  buyer uuid := auth.uid();
  entered_code text := upper(btrim(coalesce(coupon_code, '')));
  g     record;
  cp    public.coupons%rowtype;
  found_any boolean := false;
begin
  if buyer is null then raise exception 'NOT_SIGNED_IN'; end if;
  if entered_code !~ '^[A-Z0-9]{4,20}$' then raise exception 'COUPON_NOT_FOUND'; end if;

  for g in
    select l.store_id as sid, s.name as sname, sum(l.price_minor * c.quantity)::bigint as sub
      from public.cart_items c
      join public.listings l on l.id = c.listing_id
      join public.stores s on s.id = l.store_id
     where c.user_id = buyer
     group by l.store_id, s.name
  loop
    select * into cp from public.coupons c where c.store_id = g.sid and c.code = entered_code;
    if found then
      found_any := true;
      store_id := g.sid; store_name := g.sname; subtotal_minor := g.sub;
      problem := private.coupon_problem(cp, buyer, g.sub);
      discount_minor := case when problem is null then private.coupon_discount(cp, g.sub) else 0 end;
      return next;
    end if;
  end loop;

  if not found_any then raise exception 'COUPON_NOT_FOUND'; end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Checkout: same as before, plus an optional discount code
-- (replaces the version from migration 0006)
-- ---------------------------------------------------------------------
drop function public.place_order(text, text, text, text, text);

create function public.place_order(
  contact_name  text,
  contact_phone text,
  ship_city     text default null,
  ship_address  text default null,
  buyer_note    text default null,
  coupon_code   text default null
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
begin
  if buyer is null then
    raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege';
  end if;

  perform private.expire_stale_orders();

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
           l.stock_quantity, l.store_id, s.owner_id, s.status as store_status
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
  if entered_code <> '' and entered_code !~ '^[A-Z0-9]{4,20}$' then
    raise exception 'COUPON_NOT_FOUND' using errcode = 'check_violation';
  end if;

  -- Parent order
  new_number := 'MK-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
  insert into public.orders (order_number, buyer_id, total_minor, contact_name, contact_phone, ship_city, ship_address, buyer_note)
  values (new_number, buyer, 0, contact_name, contact_phone, ship_city, ship_address, buyer_note)
  returning id into new_order;

  -- One seller order per store, items with price snapshots
  for item in
    select l.store_id,
           sum(l.price_minor * c.quantity)::bigint as subtotal
      from public.cart_items c join public.listings l on l.id = c.listing_id
     where c.user_id = buyer
     group by l.store_id
  loop
    insert into public.seller_orders (order_id, store_id, subtotal_minor, contact_name, contact_phone, ship_city, ship_address, buyer_note)
    values (new_order, item.store_id, item.subtotal, contact_name, contact_phone, ship_city, ship_address, buyer_note)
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

  update public.orders set total_minor = total, discount_minor = total_discount where id = new_order;

  -- Reserve stock
  update public.listings l
     set stock_quantity = l.stock_quantity - c.quantity
    from public.cart_items c
   where c.user_id = buyer and c.listing_id = l.id and l.department = 'physical';

  -- Empty the cart
  delete from public.cart_items where user_id = buyer;

  -- Start the (mock) payment
  insert into public.payments (order_id, provider, provider_reference, amount_minor)
  values (new_order, 'mock', 'mock_' || replace(gen_random_uuid()::text, '-', ''), total)
  returning id into new_payment;

  return query select new_order, new_payment, new_number;
end;
$$;

revoke all on function public.place_order(text, text, text, text, text, text) from public, anon;
grant execute on function public.place_order(text, text, text, text, text, text) to authenticated;
revoke all on function public.preview_coupon(text) from public, anon;
grant execute on function public.preview_coupon(text) to authenticated;
revoke all on function private.coupon_problem(public.coupons, uuid, bigint) from public, anon, authenticated;
revoke all on function private.coupon_discount(public.coupons, bigint) from public, anon, authenticated;
