-- =====================================================================
-- MERKEB — Migration 0007: order number on seller orders
-- Run once in Supabase → SQL Editor, AFTER migration 0006.
--
-- Sellers can't read the buyer's parent order (privacy), so the shared
-- order number (e.g. MK-261129-AB12CD) is copied onto each seller order.
-- Buyer and seller can then talk about the same order number.
-- =====================================================================

alter table public.seller_orders add column order_number text;

-- Fill existing rows
update public.seller_orders so
   set order_number = o.order_number
  from public.orders o
 where o.id = so.order_id and so.order_number is null;

-- Fill new rows automatically
create function private.fill_seller_order_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select order_number into new.order_number from public.orders where id = new.order_id;
  return new;
end;
$$;

create trigger seller_orders_fill_number
  before insert on public.seller_orders
  for each row execute function private.fill_seller_order_number();

alter table public.seller_orders alter column order_number set not null;
create index seller_orders_number_idx on public.seller_orders (order_number);

revoke all on function private.fill_seller_order_number() from public, anon, authenticated;
