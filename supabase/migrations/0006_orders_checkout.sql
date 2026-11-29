-- =====================================================================
-- MERKEB — Migration 0006: orders, mock payments, checkout
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0005.
--
-- Structure (multi-vendor):
--   orders          one per checkout (the buyer's "parent" order)
--   seller_orders   one per seller inside that checkout
--   order_items     the items, with price/title SNAPSHOTS
--   payments        payment attempts (prototype: provider = 'mock')
--   payment_events  every provider event, stored ONCE (idempotency)
--
-- All writes happen through functions (no direct inserts/updates),
-- so prices, stock and totals are always calculated by the database.
--
-- PROTOTYPE NOTE: mock_payment_event() is called for the buyer's own
-- order by Merkeb's simulated payment page. With a real provider this is
-- replaced by a server-side webhook verified with the provider's secret.
-- =====================================================================

create type public.order_status        as enum ('pending_payment', 'paid', 'cancelled');
create type public.seller_order_status as enum ('awaiting_payment', 'paid', 'processing', 'shipped', 'delivered', 'completed', 'cancelled');
create type public.payment_status      as enum ('initiated', 'succeeded', 'failed', 'cancelled', 'refund_requested', 'refunded');

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table public.orders (
  id               uuid primary key default gen_random_uuid(),
  order_number     text not null unique,
  buyer_id         uuid not null references auth.users (id) on delete restrict,
  status           public.order_status not null default 'pending_payment',
  currency         char(3) not null default 'ETB',
  total_minor      bigint not null check (total_minor >= 0),
  contact_name     text not null,
  contact_phone    text not null,
  ship_city        text,
  ship_address     text,
  buyer_note       text,
  expires_at       timestamptz not null default now() + interval '30 minutes',
  paid_at          timestamptz,
  cancelled_at     timestamptz,
  created_at       timestamptz not null default now()
);
create index orders_buyer_idx on public.orders (buyer_id, created_at desc);
create index orders_pending_idx on public.orders (expires_at) where status = 'pending_payment';

create table public.seller_orders (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders (id) on delete cascade,
  store_id       uuid not null references public.stores (id) on delete restrict,
  status         public.seller_order_status not null default 'awaiting_payment',
  currency       char(3) not null default 'ETB',
  subtotal_minor bigint not null check (subtotal_minor >= 0),
  -- Copy of the delivery details for THIS seller only
  contact_name   text not null,
  contact_phone  text not null,
  ship_city      text,
  ship_address   text,
  buyer_note     text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (order_id, store_id)
);
create index seller_orders_store_idx on public.seller_orders (store_id, created_at desc);

create table public.order_items (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references public.orders (id) on delete cascade,
  seller_order_id   uuid not null references public.seller_orders (id) on delete cascade,
  listing_id        uuid references public.listings (id) on delete set null,
  title             text not null,                 -- snapshot at purchase time
  department        public.department not null,
  unit_price_minor  bigint not null check (unit_price_minor >= 0),
  quantity          smallint not null check (quantity between 1 and 99),
  line_total_minor  bigint not null check (line_total_minor >= 0)
);
create index order_items_seller_order_idx on public.order_items (seller_order_id);
create index order_items_order_idx on public.order_items (order_id);

create table public.payments (
  id                  uuid primary key default gen_random_uuid(),
  order_id            uuid not null references public.orders (id) on delete cascade,
  provider            text not null default 'mock' check (provider in ('mock')),
  provider_reference  text not null unique,
  status              public.payment_status not null default 'initiated',
  amount_minor        bigint not null check (amount_minor >= 0),
  currency            char(3) not null default 'ETB',
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index payments_order_idx on public.payments (order_id, created_at desc);

create table public.payment_events (
  id                 bigint generated always as identity primary key,
  payment_id         uuid not null references public.payments (id) on delete cascade,
  provider_event_id  text not null unique,           -- idempotency key
  event_type         text not null,
  received_at        timestamptz not null default now()
);

create trigger seller_orders_set_updated_at before update on public.seller_orders
  for each row execute function private.set_updated_at();
create trigger payments_set_updated_at before update on public.payments
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------
-- Helper: release stock of an unpaid order and cancel it
-- ---------------------------------------------------------------------
create function private.release_order(target_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- give reserved stock back (physical items only)
  update public.listings l
     set stock_quantity = l.stock_quantity + i.qty
    from (select listing_id, sum(quantity)::int as qty
            from public.order_items
           where order_id = target_order and department = 'physical' and listing_id is not null
           group by listing_id) i
   where l.id = i.listing_id;

  update public.orders set status = 'cancelled', cancelled_at = now()
   where id = target_order and status = 'pending_payment';
  update public.seller_orders set status = 'cancelled' where order_id = target_order;
  update public.payments set status = 'cancelled'
   where order_id = target_order and status = 'initiated';
end;
$$;

-- Unpaid orders older than 30 minutes give their stock back.
create function private.expire_stale_orders()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  stale uuid;
begin
  for stale in
    select id from public.orders
     where status = 'pending_payment' and expires_at < now()
     for update skip locked
  loop
    perform private.release_order(stale);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- CHECKOUT: cart → order (+ seller orders + items) → payment
-- ---------------------------------------------------------------------
create function public.place_order(
  contact_name  text,
  contact_phone text,
  ship_city     text default null,
  ship_address  text default null,
  buyer_note    text default null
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

    total := total + item.subtotal;
  end loop;

  update public.orders set total_minor = total where id = new_order;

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

-- ---------------------------------------------------------------------
-- MOCK PAYMENT EVENTS (simulated provider callback)
--   event_kind: 'payment.succeeded' | 'payment.failed'
--   event_id:   unique per event → duplicates are ignored
-- ---------------------------------------------------------------------
create function public.mock_payment_event(
  target_payment  uuid,
  event_kind      text,   -- 'payment.succeeded' | 'payment.failed'
  event_id        text    -- unique ID of this provider event (idempotency key)
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  pay   record;
  ord   record;
begin
  select p.* into pay from public.payments p where p.id = target_payment for update;
  if not found then raise exception 'PAYMENT_NOT_FOUND' using errcode = 'no_data_found'; end if;

  select o.* into ord from public.orders o where o.id = pay.order_id for update;
  if ord.buyer_id is distinct from auth.uid() then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'no_data_found';   -- don't reveal others' payments
  end if;
  if pay.provider <> 'mock' then
    raise exception 'NOT_A_MOCK_PAYMENT' using errcode = 'check_violation';
  end if;
  if event_kind not in ('payment.succeeded', 'payment.failed') then
    raise exception 'UNKNOWN_EVENT' using errcode = 'check_violation';
  end if;
  if event_id is null or char_length(event_id) not between 8 and 100 then
    raise exception 'INVALID_EVENT_ID' using errcode = 'check_violation';
  end if;

  -- Idempotency: the same event is processed only once
  insert into public.payment_events (payment_id, provider_event_id, event_type)
  values (pay.id, event_id, event_kind)
  on conflict (provider_event_id) do nothing;
  if not found then
    return 'duplicate_ignored';
  end if;

  -- State machine: only an 'initiated' payment on an unpaid order can change
  if pay.status <> 'initiated' or ord.status <> 'pending_payment' then
    return 'no_change';
  end if;

  if event_kind = 'payment.succeeded' then
    update public.payments set status = 'succeeded' where id = pay.id;
    update public.orders set status = 'paid', paid_at = now() where id = ord.id;
    update public.seller_orders set status = 'paid' where order_id = ord.id;
    return 'paid';
  else
    update public.payments set status = 'failed' where id = pay.id;
    return 'failed';
  end if;
end;
$$;

-- Try paying again after a failed attempt (order must still be unpaid)
create function public.retry_payment(target_order uuid)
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
  if not found or ord.status <> 'pending_payment' then
    raise exception 'ORDER_NOT_PAYABLE' using errcode = 'check_violation';
  end if;
  update public.payments set status = 'cancelled' where order_id = ord.id and status = 'initiated';
  insert into public.payments (order_id, provider, provider_reference, amount_minor)
  values (ord.id, 'mock', 'mock_' || replace(gen_random_uuid()::text, '-', ''), ord.total_minor)
  returning id into new_payment;
  return new_payment;
end;
$$;

-- Buyer cancels an unpaid order → stock goes back
create function public.cancel_unpaid_order(target_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.orders
                  where id = target_order and buyer_id = auth.uid() and status = 'pending_payment') then
    raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'check_violation';
  end if;
  perform private.release_order(target_order);
end;
$$;

-- ---------------------------------------------------------------------
-- ROW-LEVEL SECURITY (read-only for users; writes only via functions)
-- ---------------------------------------------------------------------
alter table public.orders         enable row level security;
alter table public.seller_orders  enable row level security;
alter table public.order_items    enable row level security;
alter table public.payments       enable row level security;
alter table public.payment_events enable row level security;

create function private.is_my_order(check_order uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.orders where id = check_order and buyer_id = (select auth.uid()));
$$;

create policy "Buyers view their orders" on public.orders for select to authenticated
  using (buyer_id = (select auth.uid()));

create policy "Buyers view their seller orders" on public.seller_orders for select to authenticated
  using (private.is_my_order(order_id));
create policy "Sellers view their own store's orders" on public.seller_orders for select to authenticated
  using (private.owns_store(store_id));

create policy "Buyers view their order items" on public.order_items for select to authenticated
  using (private.is_my_order(order_id));
create policy "Sellers view items of their own store's orders" on public.order_items for select to authenticated
  using (exists (select 1 from public.seller_orders so where so.id = seller_order_id and private.owns_store(so.store_id)));

create policy "Buyers view their payments" on public.payments for select to authenticated
  using (private.is_my_order(order_id));
-- payment_events: no policies → nobody reads them through the API

revoke all on public.orders, public.seller_orders, public.order_items, public.payments, public.payment_events
  from anon, authenticated;
grant select on public.orders, public.seller_orders, public.order_items, public.payments to authenticated;

revoke all on function public.place_order(text, text, text, text, text) from public, anon;
revoke all on function public.mock_payment_event(uuid, text, text) from public, anon;
revoke all on function public.retry_payment(uuid) from public, anon;
revoke all on function public.cancel_unpaid_order(uuid) from public, anon;
grant execute on function public.place_order(text, text, text, text, text) to authenticated;
grant execute on function public.mock_payment_event(uuid, text, text) to authenticated;
grant execute on function public.retry_payment(uuid) to authenticated;
grant execute on function public.cancel_unpaid_order(uuid) to authenticated;

revoke all on function private.is_my_order(uuid) from public, anon;
grant execute on function private.is_my_order(uuid) to authenticated;
revoke all on function private.release_order(uuid) from public, anon, authenticated;
revoke all on function private.expire_stale_orders() from public, anon, authenticated;
