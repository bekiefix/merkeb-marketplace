-- =====================================================================
-- MERKEB — Migration 0005: wishlist and cart
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0004.
--
-- Rules enforced by the database:
--   • Each user sees and changes ONLY their own cart and wishlist.
--   • You can only add ACTIVE listings, and never your own listings.
--   • Digital products and services always have quantity 1.
--   • Physical quantity is 1–99 (stock is re-checked at checkout).
-- =====================================================================

create table public.wishlist_items (
  user_id     uuid not null references auth.users (id) on delete cascade,
  listing_id  uuid not null references public.listings (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, listing_id)
);

create table public.cart_items (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  listing_id  uuid not null references public.listings (id) on delete cascade,
  quantity    smallint not null default 1 check (quantity between 1 and 99),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, listing_id)
);
create index cart_items_user_idx on public.cart_items (user_id);
create index wishlist_items_listing_idx on public.wishlist_items (listing_id);

create trigger cart_items_set_updated_at before update on public.cart_items
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------
-- Checks when adding/changing items
-- ---------------------------------------------------------------------
create function private.check_shopping_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  l_department public.department;
  l_status     public.listing_status;
  l_owner      uuid;
  s_status     public.store_status;
begin
  select l.department, l.status, s.owner_id, s.status
    into l_department, l_status, l_owner, s_status
  from public.listings l
  join public.stores s on s.id = l.store_id
  where l.id = new.listing_id;

  if l_status is distinct from 'active' or s_status is distinct from 'active' then
    raise exception 'This listing is not available' using errcode = 'check_violation';
  end if;
  if l_owner = new.user_id then
    raise exception 'You cannot buy or save your own listing' using errcode = 'check_violation';
  end if;

  -- Only the cart has a quantity column
  if tg_table_name = 'cart_items' and l_department in ('digital', 'service') then
    new.quantity := 1;
  end if;
  return new;
end;
$$;

create trigger cart_items_check
  before insert or update of listing_id, quantity on public.cart_items
  for each row execute function private.check_shopping_item();
create trigger wishlist_items_check
  before insert on public.wishlist_items
  for each row execute function private.check_shopping_item();

-- ---------------------------------------------------------------------
-- ROW-LEVEL SECURITY: your own rows only
-- ---------------------------------------------------------------------
alter table public.wishlist_items enable row level security;
alter table public.cart_items     enable row level security;

create policy "Users manage their own wishlist"
  on public.wishlist_items for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "Users manage their own cart"
  on public.cart_items for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.wishlist_items, public.cart_items from anon, authenticated;
grant select, insert, delete on public.wishlist_items to authenticated;
grant select, insert, delete on public.cart_items to authenticated;
grant update (quantity) on public.cart_items to authenticated;

revoke all on function private.check_shopping_item() from public, anon, authenticated;
