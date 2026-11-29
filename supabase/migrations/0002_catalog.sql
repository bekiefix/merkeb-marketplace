-- =====================================================================
-- MERKEB — Migration 0002: catalog (categories, stores, listings)
-- Run once in Supabase → SQL Editor, AFTER migration 0001.
--
-- Security model:
--   • Anyone (even signed-out visitors) can browse ACTIVE stores and
--     ACTIVE listings. Drafts and paused listings are visible only to
--     their owner.
--   • Each user can open ONE store (prototype rule) and manage only
--     their own store and listings.
--   • Owners can NEVER change their own verification status, suspend
--     status, or un-remove a listing taken down by moderators.
--   • Money is stored as integer minor units (santim) + currency.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Allowed values
-- ---------------------------------------------------------------------
create type public.department          as enum ('physical', 'digital', 'service');
create type public.store_status        as enum ('active', 'suspended');
create type public.verification_status as enum ('unverified', 'pending', 'verified', 'rejected');
create type public.listing_status      as enum ('draft', 'active', 'paused', 'removed');
create type public.item_condition      as enum ('new', 'used', 'refurbished');

-- ---------------------------------------------------------------------
-- 2. CATEGORIES (managed by Merkeb, read by everyone)
-- ---------------------------------------------------------------------
create table public.categories (
  id          smallint generated always as identity primary key,
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name        text not null check (char_length(name) between 2 and 60),
  names       jsonb not null default '{}'::jsonb,      -- translations: {"am": "...", "om": "..."}
  department  public.department not null,
  parent_id   smallint references public.categories (id) on delete restrict,
  sort_order  smallint not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
create index categories_parent_idx on public.categories (parent_id);

-- ---------------------------------------------------------------------
-- 3. STORES (one per seller in the prototype)
-- ---------------------------------------------------------------------
create table public.stores (
  id                   uuid primary key default gen_random_uuid(),
  owner_id             uuid not null unique references auth.users (id) on delete cascade,
  slug                 text not null unique
                         check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 60),
  name                 text not null check (char_length(name) between 2 and 80),
  tagline              text check (char_length(tagline) <= 140),
  description          text check (char_length(description) <= 2000),
  city                 text check (char_length(city) <= 80),
  region               text check (char_length(region) <= 80),
  country_code         char(2) not null default 'ET',
  status               public.store_status not null default 'active',
  verification_status  public.verification_status not null default 'unverified',
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 4. LISTINGS (physical products, digital products, services)
-- ---------------------------------------------------------------------
create table public.listings (
  id                      uuid primary key default gen_random_uuid(),
  store_id                uuid not null references public.stores (id) on delete cascade,
  department              public.department not null,
  category_id             smallint not null references public.categories (id) on delete restrict,
  title                   text not null check (char_length(title) between 3 and 140),
  slug                    text not null
                            check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 160),
  description             text check (char_length(description) <= 5000),

  -- Money: integer minor units (ETB 1,250.50 = 125050). Never decimals.
  price_minor             bigint not null check (price_minor >= 0),
  compare_at_price_minor  bigint check (compare_at_price_minor > price_minor),
  currency                char(3) not null default 'ETB' check (currency in ('ETB', 'USD', 'EUR', 'GBP')),

  status                  public.listing_status not null default 'draft',

  -- Physical products
  stock_quantity          integer check (stock_quantity >= 0),
  condition               public.item_condition,
  -- Services
  delivery_days           smallint check (delivery_days between 1 and 365),
  -- Shown on cards, e.g. "Addis Ababa: 1–2 days" or "Instant download"
  delivery_note           text check (char_length(delivery_note) <= 120),

  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),

  unique (store_id, slug),
  -- Each department has its own required fields
  constraint physical_needs_stock   check (department <> 'physical' or (stock_quantity is not null and condition is not null)),
  constraint service_needs_delivery check (department <> 'service'  or delivery_days is not null),
  constraint non_physical_no_stock  check (department =  'physical' or (stock_quantity is null and condition is null))
);
create index listings_store_idx    on public.listings (store_id);
create index listings_category_idx on public.listings (category_id);
create index listings_browse_idx   on public.listings (status, department, created_at desc);

-- ---------------------------------------------------------------------
-- 5. Triggers: updated_at, and "listing department must match category"
-- ---------------------------------------------------------------------
create trigger stores_set_updated_at   before update on public.stores
  for each row execute function private.set_updated_at();
create trigger listings_set_updated_at before update on public.listings
  for each row execute function private.set_updated_at();

create function private.check_listing_category()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  cat_department public.department;
  cat_active boolean;
begin
  select department, is_active into cat_department, cat_active
  from public.categories where id = new.category_id;

  if cat_department is distinct from new.department then
    raise exception 'Category does not belong to the % department', new.department
      using errcode = 'check_violation';
  end if;
  if not cat_active then
    raise exception 'Category is not active' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger listings_check_category
  before insert or update of category_id, department on public.listings
  for each row execute function private.check_listing_category();

-- ---------------------------------------------------------------------
-- 6. Helper: does the CURRENT user own this store?
-- ---------------------------------------------------------------------
create function private.owns_store(check_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.stores
    where id = check_store_id and owner_id = (select auth.uid())
  );
$$;

-- ---------------------------------------------------------------------
-- 7. ROW-LEVEL SECURITY
-- ---------------------------------------------------------------------
alter table public.categories enable row level security;
alter table public.stores     enable row level security;
alter table public.listings   enable row level security;

-- Categories: everyone reads active ones; admins see all.
create policy "Anyone can view active categories"
  on public.categories for select
  to anon, authenticated
  using (is_active);

-- Stores: everyone sees active stores; owners always see their own.
create policy "Anyone can view active stores"
  on public.stores for select
  to anon, authenticated
  using (status = 'active');

create policy "Owners can view their own store"
  on public.stores for select
  to authenticated
  using (owner_id = (select auth.uid()));

create policy "Users can create their own store"
  on public.stores for insert
  to authenticated
  with check (owner_id = (select auth.uid()));

create policy "Owners can update their own active store"
  on public.stores for update
  to authenticated
  using (owner_id = (select auth.uid()) and status = 'active')
  with check (owner_id = (select auth.uid()));

-- Listings: everyone sees active listings in active stores.
create policy "Anyone can view active listings"
  on public.listings for select
  to anon, authenticated
  using (
    status = 'active'
    and exists (select 1 from public.stores s where s.id = store_id and s.status = 'active')
  );

create policy "Owners can view all their own listings"
  on public.listings for select
  to authenticated
  using (private.owns_store(store_id));

create policy "Owners can add listings to their own store"
  on public.listings for insert
  to authenticated
  with check (private.owns_store(store_id) and status in ('draft', 'active', 'paused'));

create policy "Owners can update their own listings"
  on public.listings for update
  to authenticated
  using (private.owns_store(store_id) and status <> 'removed')     -- can't touch moderated listings
  with check (private.owns_store(store_id) and status in ('draft', 'active', 'paused'));

-- (No DELETE policies: listings are paused, not deleted, to keep order history intact.)

-- ---------------------------------------------------------------------
-- 8. EXPLICIT GRANTS
-- ---------------------------------------------------------------------
revoke all on public.categories, public.stores, public.listings from anon, authenticated;

grant select on public.categories to anon, authenticated;
grant select on public.stores     to anon, authenticated;
grant select on public.listings   to anon, authenticated;

-- Stores: owners may set these columns (NOT status, verification_status, owner_id after creation)
grant insert (owner_id, slug, name, tagline, description, city, region)
  on public.stores to authenticated;
grant update (name, tagline, description, city, region)
  on public.stores to authenticated;

-- Listings: owners may set these columns (store and department are fixed after creation)
grant insert (store_id, department, category_id, title, slug, description,
              price_minor, compare_at_price_minor, currency, status,
              stock_quantity, condition, delivery_days, delivery_note)
  on public.listings to authenticated;
grant update (category_id, title, slug, description,
              price_minor, compare_at_price_minor, currency, status,
              stock_quantity, condition, delivery_days, delivery_note)
  on public.listings to authenticated;

revoke all on function private.owns_store(uuid) from public, anon;
grant execute on function private.owns_store(uuid) to authenticated;
revoke all on function private.check_listing_category() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 9. STARTER CATEGORIES (names in English; translations added in Phase 10)
-- ---------------------------------------------------------------------
insert into public.categories (slug, name, department, sort_order) values
  ('electronics',   'Electronics',            'physical', 10),
  ('fashion',       'Fashion',                'physical', 20),
  ('home-kitchen',  'Home and kitchen',       'physical', 30),
  ('beauty',        'Beauty and personal care','physical', 40),
  ('coffee-food',   'Coffee and food',        'physical', 50),
  ('handmade',      'Handmade and crafts',    'physical', 60),
  ('books',         'Books',                  'physical', 70),
  ('ebooks',        'E-books',                'digital',  10),
  ('courses',       'Online courses',         'digital',  20),
  ('templates',     'Templates',              'digital',  30),
  ('music-audio',   'Music and audio',        'digital',  40),
  ('software',      'Software and apps',      'digital',  50),
  ('design',        'Design',                 'service',  10),
  ('writing',       'Writing and translation','service',  20),
  ('tutoring',      'Tutoring',               'service',  30),
  ('repairs',       'Repairs',                'service',  40),
  ('tech-services', 'Tech and IT',            'service',  50),
  ('events',        'Events and photography', 'service',  60);

-- Subcategories (examples)
insert into public.categories (slug, name, department, parent_id, sort_order)
select v.slug, v.name, 'physical', c.id, v.sort_order
from (values
  ('phones',        'Phones',              'electronics', 10),
  ('computers',     'Computers',           'electronics', 20),
  ('accessories',   'Accessories',         'electronics', 30),
  ('traditional-clothing', 'Traditional clothing', 'fashion', 10),
  ('shoes',         'Shoes',               'fashion',     20)
) as v(slug, name, parent_slug, sort_order)
join public.categories c on c.slug = v.parent_slug;
