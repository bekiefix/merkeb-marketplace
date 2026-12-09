-- =====================================================================
-- MARZENEB — Migration 0042: where orders come from (Facebook and others)
-- Run once in Supabase → SQL Editor, after 0041.
--
-- When a buyer arrives from Facebook (or another site / campaign) and then
-- orders, the order remembers the source. Sellers see "orders by source"
-- for their store. Nothing is stored about the person — only a word like
-- "facebook" on the order.
-- =====================================================================

alter table public.orders add column if not exists source text check (source ~ '^[a-z0-9._-]{1,40}$');

-- The buyer's own browser sets it right after checkout (once, within 30 minutes)
create function public.set_order_source(target uuid, src text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if src is null or src !~ '^[a-z0-9._-]{1,40}$' then return; end if;
  update public.orders set source = src
   where id = target and buyer_id = auth.uid() and source is null and created_at > now() - interval '30 minutes';
end;
$$;

-- For the seller: orders and sales per source, last N days
create function public.seller_orders_by_source(days integer default 30)
returns table (source text, orders bigint, sales_minor bigint)
language sql stable security definer set search_path = ''
as $$
  select coalesce(o.source, 'direct'), count(*), coalesce(sum(so.subtotal_minor), 0)::bigint
    from public.seller_orders so
    join public.orders o on o.id = so.order_id
    join public.stores s on s.id = so.store_id and s.owner_id = auth.uid()
   where so.created_at > now() - make_interval(days => least(greatest(coalesce(days, 30), 1), 365))
     and so.status <> 'cancelled'
   group by 1
   order by 2 desc;
$$;

revoke all on function public.set_order_source(uuid, text) from public, anon;
grant execute on function public.set_order_source(uuid, text) to authenticated;
revoke all on function public.seller_orders_by_source(integer) from public, anon;
grant execute on function public.seller_orders_by_source(integer) to authenticated;
