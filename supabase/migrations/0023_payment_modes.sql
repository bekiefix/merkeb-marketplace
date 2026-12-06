-- =====================================================================
-- MARZENEB — Migration 0023: payment modes (admin switch)
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0022.
--
-- The admin chooses how buyers pay:
--   'platform' → buyers pay through Marzeneb (prototype: simulated payment).
--                The admin sets a COMMISSION (% taken from what each seller
--                receives) and a SERVICE FEE (% and/or fixed birr added for
--                the buyer). Both can be 0.
--   'direct'   → "pay each other": free marketplace. After placing an order
--                the buyer sees each seller's telebirr / bank accounts, sends
--                the money, and types the transaction number. The seller
--                checks their account and confirms. Marzeneb takes nothing
--                and never touches the money.
--
-- Every order remembers the mode and the fees it was placed with, so
-- changing the setting never changes existing orders.
-- Every change of the setting is written to the admin audit log.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The setting (exactly one row)
-- ---------------------------------------------------------------------
create table public.platform_settings (
  id                       boolean primary key default true check (id),
  payment_mode             text not null default 'platform' check (payment_mode in ('platform', 'direct')),
  commission_bps           integer not null default 0 check (commission_bps between 0 and 3000),     -- 100 = 1%
  service_fee_bps          integer not null default 0 check (service_fee_bps between 0 and 2000),
  service_fee_fixed_minor  bigint  not null default 0 check (service_fee_fixed_minor between 0 and 100000), -- max 1,000 birr
  updated_at               timestamptz not null default now(),
  updated_by               uuid references auth.users (id) on delete set null
);
insert into public.platform_settings (id) values (true);

alter table public.platform_settings enable row level security;
revoke all on public.platform_settings from anon, authenticated;
-- No policies: read it with public.payment_settings(), change it with the admin function.

-- Anyone may read the current mode and fees (checkout shows them).
create function public.payment_settings()
returns table (payment_mode text, commission_bps integer, service_fee_bps integer, service_fee_fixed_minor bigint, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.payment_mode, s.commission_bps, s.service_fee_bps, s.service_fee_fixed_minor, s.updated_at
    from public.platform_settings s where s.id;
$$;
revoke all on function public.payment_settings() from public;
grant execute on function public.payment_settings() to anon, authenticated;

-- The audit log may now record settings changes
alter table public.admin_audit_log drop constraint admin_audit_log_target_type_check;
alter table public.admin_audit_log add constraint admin_audit_log_target_type_check
  check (target_type in ('user', 'store', 'listing', 'review', 'report', 'voucher', 'dispute', 'verification', 'order', 'settings'));

-- ADMIN ONLY: switch mode / change fees (a reason is required and logged)
create function public.admin_update_payment_settings(
  new_mode                text,
  new_commission_bps      integer,
  new_service_fee_bps     integer,
  new_service_fee_fixed   bigint,
  reason                  text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  why  text;
  old  public.platform_settings%rowtype;
begin
  if not private.is_admin() then
    raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  why := private.require_reason(reason);
  if new_mode not in ('platform', 'direct')
     or new_commission_bps is null or new_commission_bps not between 0 and 3000
     or new_service_fee_bps is null or new_service_fee_bps not between 0 and 2000
     or new_service_fee_fixed is null or new_service_fee_fixed not between 0 and 100000 then
    raise exception 'INVALID_SETTING' using errcode = 'check_violation';
  end if;

  select * into old from public.platform_settings where id for update;
  update public.platform_settings
     set payment_mode = new_mode,
         commission_bps = new_commission_bps,
         service_fee_bps = new_service_fee_bps,
         service_fee_fixed_minor = new_service_fee_fixed,
         updated_at = now(),
         updated_by = auth.uid()
   where id;

  perform private.log_admin_action(
    'payment_settings_changed', 'settings', null, 'Payment settings', why,
    jsonb_build_object(
      'before', jsonb_build_object('mode', old.payment_mode, 'commission_bps', old.commission_bps,
                                   'service_fee_bps', old.service_fee_bps, 'service_fee_fixed_minor', old.service_fee_fixed_minor),
      'after',  jsonb_build_object('mode', new_mode, 'commission_bps', new_commission_bps,
                                   'service_fee_bps', new_service_fee_bps, 'service_fee_fixed_minor', new_service_fee_fixed)));
end;
$$;
revoke all on function public.admin_update_payment_settings(text, integer, integer, bigint, text) from public, anon;
grant execute on function public.admin_update_payment_settings(text, integer, integer, bigint, text) to authenticated;

-- ADMIN ONLY: what Marzeneb earned from fees in the last 30 days
create function public.admin_payment_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  return jsonb_build_object(
    'commission_30d_minor', (select coalesce(sum(so.commission_minor), 0) from public.seller_orders so
                              join public.orders o on o.id = so.order_id
                             where o.payment_mode = 'platform' and so.status not in ('awaiting_payment', 'cancelled')
                               and o.created_at > now() - interval '30 days'),
    'service_fees_30d_minor', (select coalesce(sum(o.service_fee_minor), 0) from public.orders o
                               where o.status = 'paid' and o.created_at > now() - interval '30 days'),
    'platform_orders_30d', (select count(*) from public.orders o
                             where o.payment_mode = 'platform' and o.status = 'paid' and o.created_at > now() - interval '30 days'),
    'direct_orders_30d', (select count(*) from public.orders o
                           where o.payment_mode = 'direct' and o.status = 'paid' and o.created_at > now() - interval '30 days'),
    'direct_waiting', (select count(*) from public.seller_orders so
                        where so.status = 'awaiting_payment' and so.direct_status = 'reported'),
    'stores_without_account', (select count(*) from public.stores s
                                where s.status = 'active'
                                  and not exists (select 1 from public.seller_payment_accounts a where a.store_id = s.id))
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Sellers' payment accounts (telebirr, CBE, …)
-- ---------------------------------------------------------------------
create table public.seller_payment_accounts (
  id              uuid primary key default gen_random_uuid(),
  store_id        uuid not null references public.stores (id) on delete cascade,
  method          text not null check (method in ('telebirr', 'cbe', 'cbe_birr', 'awash', 'dashen', 'abyssinia',
                                                  'coop', 'oromia', 'amhara', 'mpesa', 'other')),
  provider_name   text check (char_length(provider_name) <= 60),           -- bank/wallet name when method = 'other'
  account_name    text not null check (char_length(account_name) between 2 and 80),
  account_number  text not null check (account_number ~ '^[0-9+][0-9 -]{3,39}$'),
  created_at      timestamptz not null default now(),
  check (method <> 'other' or char_length(btrim(coalesce(provider_name, ''))) >= 2),
  unique (store_id, method, account_number)
);
create index seller_payment_accounts_store_idx on public.seller_payment_accounts (store_id);

alter table public.seller_payment_accounts enable row level security;
create policy "Sellers see their own payment accounts" on public.seller_payment_accounts
  for select to authenticated using (private.owns_store(store_id));
create policy "Admins see payment accounts" on public.seller_payment_accounts
  for select to authenticated using ((select private.is_admin()));
revoke all on public.seller_payment_accounts from anon, authenticated;
grant select on public.seller_payment_accounts to authenticated;
-- Buyers never read this table: they get the accounts of THEIR order via order_payment_accounts().

create function public.seller_add_payment_account(method text, account_name text, account_number text, provider_name text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  my_store uuid;
  new_id   uuid;
begin
  select s.id into my_store from public.stores s where s.owner_id = auth.uid();
  if my_store is null then
    raise exception 'NO_STORE' using errcode = 'check_violation';
  end if;
  if private.is_suspended(auth.uid()) then
    raise exception 'ACCOUNT_SUSPENDED' using errcode = 'insufficient_privilege';
  end if;
  if (select count(*) from public.seller_payment_accounts a where a.store_id = my_store) >= 6 then
    raise exception 'TOO_MANY_ACCOUNTS' using errcode = 'check_violation';
  end if;
  account_name   := btrim(coalesce(account_name, ''));
  account_number := regexp_replace(btrim(coalesce(account_number, '')), '\s+', ' ', 'g');
  provider_name  := nullif(btrim(coalesce(provider_name, '')), '');
  if method is distinct from 'other' then provider_name := null; end if;

  insert into public.seller_payment_accounts (store_id, method, provider_name, account_name, account_number)
  values (my_store, method, provider_name, account_name, account_number)
  returning id into new_id;
  return new_id;
exception
  when unique_violation then raise exception 'ACCOUNT_EXISTS' using errcode = 'check_violation';
  when check_violation then
    if sqlerrm in ('NO_STORE', 'TOO_MANY_ACCOUNTS') then raise; end if;
    raise exception 'INVALID_ACCOUNT' using errcode = 'check_violation';
end;
$$;

create function public.seller_remove_payment_account(target_account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.seller_payment_accounts a
   where a.id = target_account and private.owns_store(a.store_id);
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'no_data_found';
  end if;
end;
$$;

revoke all on function public.seller_add_payment_account(text, text, text, text) from public, anon;
revoke all on function public.seller_remove_payment_account(uuid) from public, anon;
grant execute on function public.seller_add_payment_account(text, text, text, text) to authenticated;
grant execute on function public.seller_remove_payment_account(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Orders remember their mode, fees and direct-payment progress
-- ---------------------------------------------------------------------
alter table public.orders
  add column payment_mode      text not null default 'platform' check (payment_mode in ('platform', 'direct')),
  add column service_fee_minor bigint not null default 0 check (service_fee_minor >= 0);

alter table public.seller_orders
  add column commission_bps       integer not null default 0 check (commission_bps between 0 and 3000),
  add column commission_minor     bigint  not null default 0 check (commission_minor >= 0),
  -- "pay each other" progress (null for orders paid through Marzeneb)
  add column direct_status        text check (direct_status in ('awaiting', 'reported', 'confirmed', 'rejected')),
  add column direct_method        text check (char_length(direct_method) <= 40),
  add column direct_reference     text check (char_length(direct_reference) <= 60),
  add column direct_reported_at   timestamptz,
  add column direct_confirmed_at  timestamptz,
  add column direct_seller_note   text check (char_length(direct_seller_note) <= 200);

-- Buyer: the payment accounts of the sellers in MY direct order
create function public.order_payment_accounts(target_order uuid)
returns table (seller_order_id uuid, method text, provider_name text, account_name text, account_number text)
language sql
stable
security definer
set search_path = ''
as $$
  select so.id, a.method, a.provider_name, a.account_name, a.account_number
    from public.orders o
    join public.seller_orders so on so.order_id = o.id
    join public.seller_payment_accounts a on a.store_id = so.store_id
   where o.id = target_order
     and o.buyer_id = (select auth.uid())
     and o.payment_mode = 'direct'
     and so.status <> 'cancelled'
   order by so.id, a.created_at;
$$;
revoke all on function public.order_payment_accounts(uuid) from public, anon;
grant execute on function public.order_payment_accounts(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Releasing unpaid parts of an order (works per seller now, because
--    in "pay each other" mode each seller is paid separately)
-- ---------------------------------------------------------------------
create function private.release_seller_order(target uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.seller_orders where id = target and status = 'awaiting_payment') then
    return;
  end if;
  update public.listings l
     set stock_quantity = l.stock_quantity + i.qty
    from (select listing_id, sum(quantity)::int as qty
            from public.order_items
           where seller_order_id = target and department = 'physical' and listing_id is not null
           group by listing_id) i
   where l.id = i.listing_id;
  update public.seller_orders set status = 'cancelled' where id = target;
end;
$$;

-- Order status follows its seller parts:
--   nothing left unpaid → 'paid' (if any part was paid) or 'cancelled'
create function private.refresh_order_status(target_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  open_parts int;
  paid_parts int;
begin
  if not exists (select 1 from public.orders where id = target_order and status = 'pending_payment') then
    return;
  end if;
  select count(*) filter (where status = 'awaiting_payment'),
         count(*) filter (where status not in ('awaiting_payment', 'cancelled'))
    into open_parts, paid_parts
    from public.seller_orders where order_id = target_order;
  if open_parts > 0 then return; end if;
  if paid_parts > 0 then
    update public.orders set status = 'paid', paid_at = now() where id = target_order;
  else
    update public.orders set status = 'cancelled', cancelled_at = now() where id = target_order;
    update public.payments set status = 'cancelled' where order_id = target_order and status = 'initiated';
  end if;
end;
$$;

create or replace function private.release_order(target_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  part uuid;
begin
  for part in select id from public.seller_orders where order_id = target_order and status = 'awaiting_payment' loop
    perform private.release_seller_order(part);
  end loop;
  perform private.refresh_order_status(target_order);
end;
$$;

-- Platform orders: unpaid after 30 minutes → released.
-- Direct orders: after 24 hours, only the seller parts the buyer never reported
-- paying are released (a reported payment waits for the seller).
create or replace function private.expire_stale_orders()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  stale record;
  part  uuid;
begin
  for stale in
    select id, payment_mode from public.orders
     where status = 'pending_payment' and expires_at < now()
     for update skip locked
  loop
    if stale.payment_mode = 'direct' then
      for part in select id from public.seller_orders
                   where order_id = stale.id and status = 'awaiting_payment'
                     and coalesce(direct_status, 'awaiting') in ('awaiting', 'rejected') loop
        perform private.release_seller_order(part);
      end loop;
      perform private.refresh_order_status(stale.id);
    else
      perform private.release_order(stale.id);
    end if;
  end loop;
end;
$$;

-- Buyer cancels an unpaid order. In "pay each other" mode, parts the buyer
-- already reported paying stay open (the seller must answer first).
create or replace function public.cancel_unpaid_order(target_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ord  record;
  part uuid;
  n    int := 0;
begin
  select * into ord from public.orders
   where id = target_order and buyer_id = auth.uid() and status = 'pending_payment'
     for update;
  if not found then
    raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'check_violation';
  end if;
  if ord.payment_mode = 'direct' then
    for part in select id from public.seller_orders
                 where order_id = ord.id and status = 'awaiting_payment'
                   and coalesce(direct_status, 'awaiting') in ('awaiting', 'rejected') loop
      perform private.release_seller_order(part);
      n := n + 1;
    end loop;
    if n = 0 then
      raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'check_violation';
    end if;
    perform private.refresh_order_status(ord.id);
  else
    perform private.release_order(ord.id);
  end if;
end;
$$;

-- Simulated payments only exist for orders paid through Marzeneb
create or replace function public.retry_payment(target_order uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  ord record;
  new_payment uuid;
begin
  perform private.expire_stale_orders();
  select * into ord from public.orders where id = target_order and buyer_id = auth.uid() for update;
  if not found or ord.status <> 'pending_payment' or ord.payment_mode <> 'platform' then
    raise exception 'ORDER_NOT_PAYABLE' using errcode = 'check_violation';
  end if;
  update public.payments set status = 'cancelled' where order_id = ord.id and status = 'initiated';
  insert into public.payments (order_id, provider, provider_reference, amount_minor)
  values (ord.id, 'mock', 'mock_' || replace(gen_random_uuid()::text, '-', ''), ord.total_minor)
  returning id into new_payment;
  return new_payment;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. "Pay each other": buyer reports, seller confirms or rejects
-- ---------------------------------------------------------------------
create function public.buyer_report_direct_payment(target_seller_order uuid, paid_with text, reference text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  so     record;
  ref    text := regexp_replace(btrim(coalesce(reference, '')), '\s+', ' ', 'g');
begin
  select s.*, o.buyer_id, o.payment_mode, st.owner_id as seller_id, st.name as store_name
    into so
    from public.seller_orders s
    join public.orders o on o.id = s.order_id
    join public.stores st on st.id = s.store_id
   where s.id = target_seller_order
     for update of s;
  if not found or so.buyer_id is distinct from auth.uid() then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if so.payment_mode <> 'direct' then
    raise exception 'NOT_DIRECT_PAYMENT' using errcode = 'check_violation';
  end if;
  if so.status <> 'awaiting_payment' or so.direct_status not in ('awaiting', 'reported', 'rejected') then
    raise exception 'PAYMENT_ALREADY_HANDLED' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.seller_payment_accounts a where a.store_id = so.store_id and a.method = paid_with) then
    raise exception 'INVALID_METHOD' using errcode = 'check_violation';
  end if;
  if ref !~ '^[A-Za-z0-9][A-Za-z0-9 ./_#-]{3,59}$' then
    raise exception 'INVALID_REFERENCE' using errcode = 'check_violation';
  end if;

  update public.seller_orders
     set direct_status = 'reported', direct_method = paid_with, direct_reference = ref,
         direct_reported_at = now(), direct_seller_note = null
   where id = so.id;

  perform private.notify(so.seller_id, 'payment_reported', '💰 Payment reported for ' || so.order_number,
    'The buyer says they sent ' || to_char((so.subtotal_minor - so.discount_minor) / 100.0, 'FM999,999,990.00')
      || ' ETB (reference ' || ref || '). Check your account, then confirm.',
    '/seller/orders/' || so.id);
  return 'reported';
end;
$$;

create function public.seller_confirm_direct_payment(target_seller_order uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  so record;
begin
  select s.*, o.buyer_id, o.payment_mode, st.name as store_name
    into so
    from public.seller_orders s
    join public.orders o on o.id = s.order_id
    join public.stores st on st.id = s.store_id
   where s.id = target_seller_order
     for update of s;
  if not found or not private.owns_store(so.store_id) then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if so.payment_mode <> 'direct' then
    raise exception 'NOT_DIRECT_PAYMENT' using errcode = 'check_violation';
  end if;
  if so.status <> 'awaiting_payment' then
    raise exception 'PAYMENT_ALREADY_HANDLED' using errcode = 'check_violation';
  end if;

  perform set_config('marzeneb.actor', 'seller', true);
  perform set_config('marzeneb.note', 'Payment received', true);
  update public.seller_orders
     set direct_status = 'confirmed', direct_confirmed_at = now(), status = 'paid'
   where id = so.id;
  perform private.refresh_order_status(so.order_id);

  perform private.notify(so.buyer_id, 'payment_confirmed', '✅ Payment confirmed',
    so.store_name || ' confirmed your payment for ' || so.order_number || '.', '/orders/' || so.order_id);
  return 'confirmed';
end;
$$;

create function public.seller_reject_direct_payment(target_seller_order uuid, note text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  so  record;
  msg text := btrim(coalesce(note, ''));
begin
  select s.*, o.buyer_id, o.payment_mode, st.name as store_name
    into so
    from public.seller_orders s
    join public.orders o on o.id = s.order_id
    join public.stores st on st.id = s.store_id
   where s.id = target_seller_order
     for update of s;
  if not found or not private.owns_store(so.store_id) then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if so.payment_mode <> 'direct' or so.status <> 'awaiting_payment' or so.direct_status <> 'reported' then
    raise exception 'PAYMENT_ALREADY_HANDLED' using errcode = 'check_violation';
  end if;
  if char_length(msg) not between 5 and 200 then
    raise exception 'NOTE_REQUIRED' using errcode = 'check_violation';
  end if;

  update public.seller_orders set direct_status = 'rejected', direct_seller_note = msg where id = so.id;
  -- give the buyer time to fix it
  update public.orders set expires_at = greatest(expires_at, now() + interval '24 hours') where id = so.order_id;

  perform private.notify(so.buyer_id, 'payment_rejected', '⚠️ Payment not found',
    so.store_name || ' could not find your payment for ' || so.order_number || ': ' || msg, '/orders/' || so.order_id);
  return 'rejected';
end;
$$;

revoke all on function public.buyer_report_direct_payment(uuid, text, text) from public, anon;
revoke all on function public.seller_confirm_direct_payment(uuid) from public, anon;
revoke all on function public.seller_reject_direct_payment(uuid, text) from public, anon;
grant execute on function public.buyer_report_direct_payment(uuid, text, text) to authenticated;
grant execute on function public.seller_confirm_direct_payment(uuid) to authenticated;
grant execute on function public.seller_reject_direct_payment(uuid, text) to authenticated;
revoke all on function public.admin_payment_summary() from public, anon;
grant execute on function public.admin_payment_summary() to authenticated;
revoke all on function private.release_seller_order(uuid) from public, anon, authenticated;
revoke all on function private.refresh_order_status(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. Checkout: uses the current mode and fees
-- (replaces the version from migration 0016)
-- ---------------------------------------------------------------------
drop function public.place_order(text, text, text, text, text, text, uuid);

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
  cfg          public.platform_settings%rowtype;
  fee          bigint := 0;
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

revoke all on function public.place_order(text, text, text, text, text, text, uuid) from public, anon;
grant execute on function public.place_order(text, text, text, text, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Refunds: in "pay each other" mode the SELLER sends the money back
-- (same as migration 0020, only the buyer's message changes)
-- ---------------------------------------------------------------------
create or replace function private.issue_refund(d public.disputes, amount bigint, by_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  so      public.seller_orders%rowtype;
  o       public.orders%rowtype;
  pay_id  uuid;
  full_so boolean;
begin
  if amount <= 0 then return; end if;
  select * into so from public.seller_orders where id = d.seller_order_id for update;
  select * into o from public.orders where id = so.order_id for update;
  if amount > private.refundable_minor(so.id) then raise exception 'REFUND_TOO_LARGE:%', private.refundable_minor(so.id); end if;

  select p.id into pay_id from public.payments p where p.order_id = o.id and p.status = 'succeeded' order by p.created_at desc limit 1;

  insert into public.refunds (dispute_id, order_id, seller_order_id, payment_id, amount_minor, provider_reference, issued_by)
  values (d.id, o.id, so.id, pay_id, amount, case when o.payment_mode = 'direct' then 'direct_' else 'mock_refund_' end || replace(gen_random_uuid()::text, '-', ''), by_role);

  update public.seller_orders set refunded_minor = refunded_minor + amount where id = so.id;
  update public.orders set refunded_minor = refunded_minor + amount where id = o.id;
  if o.refunded_minor + amount >= o.total_minor and pay_id is not null then
    update public.payments set status = 'refunded', updated_at = now() where id = pay_id;
  end if;

  full_so := so.refunded_minor + amount >= so.subtotal_minor - so.discount_minor;
  if full_so and so.status <> 'cancelled' then
    -- items not shipped yet go back into stock
    if so.status in ('paid', 'processing') then
      update public.listings l
         set stock_quantity = l.stock_quantity + i.qty
        from (select oi.listing_id, sum(oi.quantity)::int as qty
                from public.order_items oi
               where oi.seller_order_id = so.id and oi.department = 'physical' and oi.listing_id is not null
               group by oi.listing_id) i
       where l.id = i.listing_id and l.stock_quantity is not null;
    end if;
    perform set_config('marzeneb.actor', case when by_role = 'staff' then 'admin' else 'seller' end, true);
    perform set_config('marzeneb.note', 'Refunded in full', true);
    update public.seller_orders set status = 'cancelled' where id = so.id;
  end if;

  -- Fully refunded first order of a referral → cancel its unused rewards
  if o.refunded_minor + amount >= o.total_minor then
    update public.vouchers v
       set status = 'cancelled', cancelled_reason = 'The qualifying order was refunded'
      from public.referrals r
     where r.first_order_id = o.id and v.referral_id = r.id and v.status = 'available';
  end if;

  perform private.notify(d.buyer_id, 'refund_issued', '💸 Refund issued',
    case when o.payment_mode = 'direct'
      then 'The seller must send you back ' || to_char(amount / 100.0, 'FM999,999,990.00') || ' ETB for order ' || so.order_number || ' to the account you paid from.'
      else 'You were refunded ' || to_char(amount / 100.0, 'FM999,999,990.00') || ' ETB for order ' || so.order_number || ' (test refund).'
    end,
    '/orders/' || o.id);
end;
$$;
