-- =====================================================================
-- MERKEB — Migration 0008: fulfillment (delivery updates + confirmation)
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0007.
--
-- Seller order status flow (forward only):
--   paid → processing → shipped → delivered → completed
--   • services skip "shipped" (paid → processing → delivered)
--   • digital-only orders become "delivered" automatically when paid
--   • only the BUYER can move delivered/shipped → completed
-- Every status change is recorded in seller_order_events (timeline).
-- =====================================================================

alter table public.seller_orders
  add column tracking_note text check (char_length(tracking_note) <= 200),
  add column shipped_at    timestamptz,
  add column delivered_at  timestamptz,
  add column completed_at  timestamptz;

create table public.seller_order_events (
  id               bigint generated always as identity primary key,
  seller_order_id  uuid not null references public.seller_orders (id) on delete cascade,
  status           public.seller_order_status not null,
  actor            text not null check (actor in ('buyer', 'seller', 'system', 'admin')),
  note             text check (char_length(note) <= 200),
  created_at       timestamptz not null default now()
);
create index seller_order_events_idx on public.seller_order_events (seller_order_id, created_at);

-- ---------------------------------------------------------------------
-- Timeline: record every status change automatically.
-- Functions below set merkeb.actor / merkeb.note for the current change.
-- ---------------------------------------------------------------------
create function private.log_seller_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  who text := coalesce(nullif(current_setting('merkeb.actor', true), ''), 'system');
begin
  if new.status is distinct from old.status then
    insert into public.seller_order_events (seller_order_id, status, actor, note)
    values (
      new.id,
      new.status,
      who,
      case
        -- automatic changes get a fixed, per-order note (never a leftover from another order)
        when who = 'system' and new.status = 'delivered' then 'Digital files available for download'
        when who = 'system' then null
        else nullif(current_setting('merkeb.note', true), '')
      end
    );
  end if;
  return new;
end;
$$;

-- Digital-only orders are delivered the moment they are paid.
create function private.auto_deliver_digital()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'paid' and old.status = 'awaiting_payment'
     and not exists (select 1 from public.order_items
                      where seller_order_id = new.id and department <> 'digital') then
    -- record the 'paid' step, then jump to delivered
    insert into public.seller_order_events (seller_order_id, status, actor) values (new.id, 'paid', 'system');
    new.status := 'delivered';
    new.delivered_at := now();
  end if;
  return new;
end;
$$;

create trigger seller_orders_auto_deliver
  before update of status on public.seller_orders
  for each row execute function private.auto_deliver_digital();
create trigger seller_orders_log_status
  after update of status on public.seller_orders
  for each row execute function private.log_seller_order_status();

-- Record the start of existing orders' timelines (orders made before this migration)
insert into public.seller_order_events (seller_order_id, status, actor, created_at)
select id, status, 'system', updated_at from public.seller_orders;

-- ---------------------------------------------------------------------
-- SELLER: move an order forward
-- ---------------------------------------------------------------------
create function public.seller_update_order_status(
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

  allowed := case so.status::text
    when 'paid'       then case when has_physical then array['processing', 'shipped'] else array['processing', 'delivered'] end
    when 'processing' then case when has_physical then array['shipped'] else array['delivered'] end
    when 'shipped'    then array['delivered']
    else array[]::text[]
  end;

  if not (next_status = any (allowed)) then
    raise exception 'INVALID_TRANSITION:%->%', so.status, next_status using errcode = 'check_violation';
  end if;

  perform set_config('merkeb.actor', 'seller', true);
  perform set_config('merkeb.note', coalesce(update_note, ''), true);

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
-- BUYER: confirm they received the items / work
-- ---------------------------------------------------------------------
create function public.buyer_confirm_received(target_order uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  so record;
begin
  select * into so from public.seller_orders where id = target_order for update;
  if not found or not private.is_my_order(so.order_id) then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if so.status not in ('shipped', 'delivered') then
    raise exception 'NOT_YET_DELIVERED' using errcode = 'check_violation';
  end if;

  perform set_config('merkeb.actor', 'buyer', true);
  perform set_config('merkeb.note', '', true);
  update public.seller_orders
     set status = 'completed',
         completed_at = now(),
         delivered_at = coalesce(delivered_at, now())
   where id = so.id;
  return 'completed';
end;
$$;

-- ---------------------------------------------------------------------
-- RLS for the timeline: buyer and seller of that order can read it
-- ---------------------------------------------------------------------
alter table public.seller_order_events enable row level security;

create policy "Buyer and seller view order timeline"
  on public.seller_order_events for select
  to authenticated
  using (exists (
    select 1 from public.seller_orders so
     where so.id = seller_order_id
       and (private.owns_store(so.store_id) or private.is_my_order(so.order_id))
  ));

revoke all on public.seller_order_events from anon, authenticated;
grant select on public.seller_order_events to authenticated;

revoke all on function public.seller_update_order_status(uuid, text, text) from public, anon;
revoke all on function public.buyer_confirm_received(uuid) from public, anon;
grant execute on function public.seller_update_order_status(uuid, text, text) to authenticated;
grant execute on function public.buyer_confirm_received(uuid) to authenticated;
revoke all on function private.log_seller_order_status() from public, anon, authenticated;
revoke all on function private.auto_deliver_digital() from public, anon, authenticated;
