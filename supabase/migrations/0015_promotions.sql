-- =====================================================================
-- MERKEB — Migration 0015: promoted (sponsored) listings
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0014.
--
--  • A seller pays a flat price to promote ONE of their active listings
--    for 3, 7 or 14 days (MOCK payment in this prototype).
--  • Promoted listings appear at the top of search, department and
--    category pages with a "Sponsored" label (max 4 at a time, random).
--  • Sellers see views (impressions) and clicks of their promotions.
--  • Prices come from the database, never from the browser.
-- =====================================================================

create table public.promotion_plans (
  id           text primary key,
  days         smallint not null check (days between 1 and 60),
  price_minor  bigint not null check (price_minor > 0),
  currency     char(3) not null default 'ETB',
  sort_order   smallint not null default 0
);
insert into public.promotion_plans (id, days, price_minor, sort_order) values
  ('3d', 3, 15000, 1),    -- 150 birr
  ('7d', 7, 30000, 2),    -- 300 birr
  ('14d', 14, 50000, 3);  -- 500 birr

create table public.promotions (
  id            uuid primary key default gen_random_uuid(),
  store_id      uuid not null references public.stores (id) on delete cascade,
  listing_id    uuid not null references public.listings (id) on delete cascade,
  plan_id       text not null references public.promotion_plans (id),
  days          smallint not null,
  price_minor   bigint not null check (price_minor > 0),
  currency      char(3) not null default 'ETB',
  status        text not null default 'pending_payment'
                check (status in ('pending_payment', 'active', 'ended', 'cancelled')),
  starts_at     timestamptz,
  ends_at       timestamptz,
  paid_at       timestamptz,
  impressions   bigint not null default 0,
  clicks        bigint not null default 0,
  created_at    timestamptz not null default now(),
  check (status <> 'active' or (starts_at is not null and ends_at > starts_at and paid_at is not null))
);
-- One running (or waiting-for-payment) promotion per listing
create unique index promotions_one_per_listing on public.promotions (listing_id)
  where status in ('pending_payment', 'active');
create index promotions_store_idx on public.promotions (store_id, created_at desc);
create index promotions_running_idx on public.promotions (ends_at) where status = 'active';

alter table public.promotion_plans enable row level security;
alter table public.promotions enable row level security;

create policy "Anyone can see promotion prices"
  on public.promotion_plans for select to anon, authenticated using (true);
create policy "Sellers see their own store's promotions"
  on public.promotions for select to authenticated
  using ((select private.owns_store(store_id)));

grant select on public.promotion_plans to anon, authenticated;
grant select on public.promotions to authenticated;
-- No direct writes: everything goes through the functions below.

-- Tidy up: finished promotions → 'ended', unpaid after 30 min → 'cancelled'
create function private.tidy_promotions(target_listing uuid default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.promotions set status = 'ended'
   where status = 'active' and ends_at <= now()
     and (target_listing is null or listing_id = target_listing);
  update public.promotions set status = 'cancelled'
   where status = 'pending_payment' and created_at < now() - interval '30 minutes'
     and (target_listing is null or listing_id = target_listing);
$$;

-- ---------------------------------------------------------------------
-- Seller: start a promotion (waits for payment)
-- ---------------------------------------------------------------------
create function public.create_promotion(target_listing uuid, plan text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  lst    record;
  p      public.promotion_plans%rowtype;
  new_id uuid;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;

  select l.id, l.store_id, l.status as listing_status, s.status as store_status
    into lst
    from public.listings l join public.stores s on s.id = l.store_id
   where l.id = target_listing;
  if not found or not private.owns_store(lst.store_id) then raise exception 'LISTING_NOT_FOUND'; end if;
  if lst.listing_status <> 'active' or lst.store_status <> 'active' then raise exception 'LISTING_NOT_ACTIVE'; end if;

  select * into p from public.promotion_plans where id = plan;
  if not found then raise exception 'INVALID_PLAN'; end if;

  perform private.tidy_promotions(target_listing);
  if exists (select 1 from public.promotions where listing_id = target_listing and status in ('pending_payment', 'active')) then
    raise exception 'ALREADY_PROMOTED';
  end if;
  if (select count(*) from public.promotions
       where store_id = lst.store_id and status in ('pending_payment', 'active')) >= 20 then
    raise exception 'TOO_MANY_PROMOTIONS';
  end if;

  insert into public.promotions (store_id, listing_id, plan_id, days, price_minor, currency)
  values (lst.store_id, target_listing, p.id, p.days, p.price_minor, p.currency)
  returning id into new_id;
  return new_id;
end;
$$;

-- ---------------------------------------------------------------------
-- MOCK payment for a promotion (prototype only — in production a payment
-- provider's verified webhook will call this instead of the seller).
-- ---------------------------------------------------------------------
create function public.mock_promotion_payment(target_promotion uuid, succeeded boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  pr public.promotions%rowtype;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  select * into pr from public.promotions where id = target_promotion for update;
  if not found or not private.owns_store(pr.store_id) then raise exception 'PROMOTION_NOT_FOUND'; end if;

  if pr.status = 'active' then return 'active'; end if;               -- paid already (double click)
  if pr.status <> 'pending_payment' then raise exception 'PROMOTION_CLOSED'; end if;
  if pr.created_at < now() - interval '30 minutes' then
    update public.promotions set status = 'cancelled' where id = pr.id;
    raise exception 'PROMOTION_EXPIRED';
  end if;

  if not succeeded then return 'pending_payment'; end if;             -- failed payment: may try again

  update public.promotions
     set status = 'active', paid_at = now(), starts_at = now(), ends_at = now() + make_interval(days => pr.days)
   where id = pr.id;
  return 'active';
end;
$$;

-- Seller: cancel a promotion that is still waiting for payment
create function public.cancel_promotion(target_promotion uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  pr public.promotions%rowtype;
begin
  select * into pr from public.promotions where id = target_promotion for update;
  if not found or not private.owns_store(pr.store_id) then raise exception 'PROMOTION_NOT_FOUND'; end if;
  if pr.status <> 'pending_payment' then raise exception 'PROMOTION_CLOSED'; end if;
  update public.promotions set status = 'cancelled' where id = pr.id;
end;
$$;

-- ---------------------------------------------------------------------
-- Public: which sponsored listings to show on a page (random, max 4)
-- ---------------------------------------------------------------------
create function public.sponsored_listings(
  dept          text default null,
  category_slug text default null,
  q             text default null,
  max_results   integer default 2
)
returns table (promotion_id uuid, listing_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select pr.id, pr.listing_id
    from public.promotions pr
    join public.listings l on l.id = pr.listing_id
    join public.stores s on s.id = l.store_id
    join public.categories c on c.id = l.category_id
    left join public.categories parent on parent.id = c.parent_id
   where pr.status = 'active'
     and now() >= pr.starts_at and now() < pr.ends_at
     and l.status = 'active' and s.status = 'active'
     and (sponsored_listings.dept is null or l.department::text = sponsored_listings.dept)
     and (sponsored_listings.category_slug is null
          or c.slug = sponsored_listings.category_slug or parent.slug = sponsored_listings.category_slug)
     and (coalesce(btrim(sponsored_listings.q), '') = ''
          or l.title ilike '%' || replace(replace(replace(btrim(left(sponsored_listings.q, 100)), '\', '\\'), '%', '\%'), '_', '\_') || '%'
          or c.name ilike '%' || replace(replace(replace(btrim(left(sponsored_listings.q, 100)), '\', '\\'), '%', '\%'), '_', '\_') || '%')
   order by random()
   limit greatest(0, least(coalesce(sponsored_listings.max_results, 2), 4));
$$;

-- Count views and clicks (only for promotions that are running)
create function public.record_promotion_impressions(promotion_ids uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.promotions
     set impressions = impressions + 1
   where id = any (promotion_ids[1:4])
     and status = 'active' and now() < ends_at;
$$;

create function public.record_promotion_click(target_promotion uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.promotions
     set clicks = clicks + 1
   where id = target_promotion
     and status = 'active' and now() < ends_at;
$$;

revoke all on function private.tidy_promotions(uuid) from public, anon, authenticated;
revoke all on function public.create_promotion(uuid, text) from public, anon;
revoke all on function public.mock_promotion_payment(uuid, boolean) from public, anon;
revoke all on function public.cancel_promotion(uuid) from public, anon;
grant execute on function public.create_promotion(uuid, text) to authenticated;
grant execute on function public.mock_promotion_payment(uuid, boolean) to authenticated;
grant execute on function public.cancel_promotion(uuid) to authenticated;
grant execute on function public.sponsored_listings(text, text, text, integer) to anon, authenticated;
grant execute on function public.record_promotion_impressions(uuid[]) to anon, authenticated;
grant execute on function public.record_promotion_click(uuid) to anon, authenticated;
