-- =====================================================================
-- MERKEB — Migration 0016: referral program and Merkeb rewards
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0015.
--
--  • Every user gets a personal invite code (link: /r/CODE).
--  • A friend who signs up with it is linked to the inviter.
--  • When the friend's FIRST paid order is at least 300 birr, BOTH get a
--    100-birr Merkeb reward (usable on orders of 500 birr or more,
--    valid 90 days). Max 20 rewards per inviter.
--  • Rewards are paid by Merkeb: sellers still receive their full amount.
--  • Everything is checked and calculated by the database.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Personal invite codes
-- ---------------------------------------------------------------------
create function private.new_referral_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   -- no 0/O, 1/I/L
  code text;
begin
  loop
    code := '';
    for i in 1..8 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.profiles where referral_code = code);
  end loop;
  return code;
end;
$$;

alter table public.profiles add column referral_code text;
update public.profiles set referral_code = private.new_referral_code() where referral_code is null;
alter table public.profiles alter column referral_code set not null;
alter table public.profiles add constraint profiles_referral_code_key unique (referral_code);
alter table public.profiles add constraint profiles_referral_code_check check (referral_code ~ '^[A-Z0-9]{8}$');
-- (Users can't change it: only display_name, phone, language and mode are updatable.)

create function private.set_referral_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.referral_code := private.new_referral_code();
  return new;
end;
$$;
create trigger profiles_referral_code before insert on public.profiles
  for each row execute function private.set_referral_code();

-- ---------------------------------------------------------------------
-- 2. Referrals and rewards (vouchers)
-- ---------------------------------------------------------------------
create table public.referrals (
  id              uuid primary key default gen_random_uuid(),
  referrer_id     uuid not null references auth.users (id) on delete cascade,
  referred_id     uuid not null unique references auth.users (id) on delete cascade,
  referred_name   text not null,                 -- e.g. "Abebe K." (never the full name)
  status          text not null default 'signed_up' check (status in ('signed_up', 'rewarded', 'not_rewarded')),
  first_order_id  uuid references public.orders (id) on delete set null,
  rewarded_at     timestamptz,
  created_at      timestamptz not null default now(),
  check (referrer_id <> referred_id)
);
create index referrals_referrer_idx on public.referrals (referrer_id, created_at desc);

create table public.vouchers (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  amount_minor     bigint not null check (amount_minor > 0),
  min_order_minor  bigint not null default 0 check (min_order_minor >= 0),
  currency         char(3) not null default 'ETB',
  reason           text not null check (reason in ('referral_inviter', 'referral_welcome')),
  referral_id      uuid references public.referrals (id) on delete set null,
  status           text not null default 'available' check (status in ('available', 'reserved', 'used')),
  order_id         uuid references public.orders (id) on delete set null,
  expires_at       timestamptz not null,
  created_at       timestamptz not null default now()
);
create index vouchers_user_idx on public.vouchers (user_id, status);

alter table public.orders add column voucher_discount_minor bigint not null default 0 check (voucher_discount_minor >= 0);

alter table public.referrals enable row level security;
alter table public.vouchers enable row level security;

create policy "Inviters see their invites; friends see their own row"
  on public.referrals for select to authenticated
  using (referrer_id = (select auth.uid()) or referred_id = (select auth.uid()));
create policy "Users see their own rewards"
  on public.vouchers for select to authenticated
  using (user_id = (select auth.uid()));

grant select (id, referrer_id, referred_name, status, rewarded_at, created_at) on public.referrals to authenticated;
grant select on public.vouchers to authenticated;
-- No direct writes for anyone.

-- ---------------------------------------------------------------------
-- 3. Link a new account to its inviter (code saved at sign-up)
-- ---------------------------------------------------------------------
create function private.record_referral()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  code     text := upper(btrim(coalesce(new.raw_user_meta_data ->> 'referral_code', '')));
  inviter  uuid;
  nm       text := btrim(coalesce(new.raw_user_meta_data ->> 'display_name', ''));
  short    text;
begin
  if code !~ '^[A-Z0-9]{8}$' then return new; end if;
  select id into inviter from public.profiles where referral_code = code;
  if inviter is null or inviter = new.id then return new; end if;

  -- "Abebe Kebede" → "Abebe K."
  short := nullif(split_part(nm, ' ', 1), '');
  if short is not null and split_part(nm, ' ', 2) <> '' then
    short := short || ' ' || left(split_part(nm, ' ', 2), 1) || '.';
  end if;

  insert into public.referrals (referrer_id, referred_id, referred_name)
  values (inviter, new.id, left(coalesce(short, 'New member'), 40))
  on conflict (referred_id) do nothing;
  return new;
exception when others then
  return new;   -- never block a sign-up because of a referral problem
end;
$$;
-- Runs after on_auth_user_created (triggers run in name order)
create trigger on_auth_user_referral
  after insert on auth.users
  for each row execute function private.record_referral();

-- ---------------------------------------------------------------------
-- 4. Give rewards after the friend's first paid order
-- ---------------------------------------------------------------------
create function private.reward_referral()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.referrals%rowtype;
begin
  if not (new.status = 'paid' and old.status <> 'paid') then return null; end if;

  select * into r from public.referrals where referred_id = new.buyer_id and status = 'signed_up' for update;
  if not found then return null; end if;

  if new.total_minor < 30000 then return null; end if;            -- needs 300 birr or more; try next order

  -- Welcome reward for the friend
  insert into public.vouchers (user_id, amount_minor, min_order_minor, reason, referral_id, expires_at)
  values (r.referred_id, 10000, 50000, 'referral_welcome', r.id, now() + interval '90 days');
  perform private.notify(r.referred_id, 'reward_new', '🎁 You got a 100-birr reward',
    'Thanks for joining Merkeb! Use it at checkout on an order of 500 birr or more within 90 days.', '/account/referrals');

  -- Reward for the inviter (max 20)
  if (select count(*) from public.referrals where referrer_id = r.referrer_id and status = 'rewarded') < 20 then
    insert into public.vouchers (user_id, amount_minor, min_order_minor, reason, referral_id, expires_at)
    values (r.referrer_id, 10000, 50000, 'referral_inviter', r.id, now() + interval '90 days');
    update public.referrals set status = 'rewarded', rewarded_at = now(), first_order_id = new.id where id = r.id;
    perform private.notify(r.referrer_id, 'reward_new', '🎁 Your friend joined — you got 100 birr',
      r.referred_name || ' made their first order. Your reward is ready.', '/account/referrals');
  else
    update public.referrals set status = 'not_rewarded', first_order_id = new.id where id = r.id;
  end if;
  return null;
end;
$$;
create trigger orders_reward_referral after update of status on public.orders
  for each row execute function private.reward_referral();

-- Paid → reward used. Cancelled/expired → reward available again.
create function private.settle_vouchers()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'paid' and old.status <> 'paid' then
    update public.vouchers set status = 'used' where order_id = new.id and status = 'reserved';
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.vouchers set status = 'available', order_id = null where order_id = new.id and status = 'reserved';
  end if;
  return null;
end;
$$;
create trigger orders_settle_vouchers after update of status on public.orders
  for each row execute function private.settle_vouchers();

-- ---------------------------------------------------------------------
-- 5. Invite page: first name of the inviter (for "Abebe invited you")
-- ---------------------------------------------------------------------
create function public.referral_inviter_name(code text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(split_part(btrim(p.display_name), ' ', 1), ''), 'A friend')
    from public.profiles p
   where p.referral_code = upper(btrim(code)) and upper(btrim(code)) ~ '^[A-Z0-9]{8}$';
$$;
grant execute on function public.referral_inviter_name(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. Checkout: same as before, plus an optional Merkeb reward
-- (replaces the version from migration 0014)
-- ---------------------------------------------------------------------
drop function public.place_order(text, text, text, text, text, text);

create function public.place_order(
  contact_name  text,
  contact_phone text,
  ship_city     text default null,
  ship_address  text default null,
  buyer_note    text default null,
  coupon_code   text default null,
  use_voucher   uuid default null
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

  -- Merkeb reward (paid by Merkeb, not by the sellers)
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

  update public.orders
     set total_minor = total, discount_minor = total_discount, voucher_discount_minor = v_discount
   where id = new_order;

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

revoke all on function public.place_order(text, text, text, text, text, text, uuid) from public, anon;
grant execute on function public.place_order(text, text, text, text, text, text, uuid) to authenticated;
revoke all on function private.new_referral_code() from public, anon, authenticated;
