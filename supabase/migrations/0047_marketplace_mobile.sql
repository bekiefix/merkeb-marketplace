-- =====================================================================
-- 0047 — Marketplace features shared by the mobile app and the website
--
--  1. Product specifications: a short list of "name: value" pairs
--     (for example "Storage: 128 GB") on physical products and services.
--  2. Product location: a product can name its own city. When it is
--     empty, the store's city is used, exactly as before.
--     search_listings() now filters on that city.
--  3. Product reports: anyone signed in can report a product (scam,
--     counterfeit, prohibited item ...). Staff see the reports and can
--     remove the product or dismiss the reports.
--
-- Safe to run once in the Supabase SQL Editor, AFTER 0046.
-- Changes no existing rows: every product starts with no specifications
-- and no city of its own (so it keeps using its store's city).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Specifications
-- ---------------------------------------------------------------------
-- Valid: a JSON array of at most 20 objects {"name": 1–40 chars, "value": 1–120 chars}.
create function private.valid_specifications(specs jsonb)
returns boolean
language sql immutable set search_path = ''
as $$
  select jsonb_typeof(specs) = 'array'
     and jsonb_array_length(specs) <= 20
     and not exists (
       select 1 from jsonb_array_elements(specs) e
        where jsonb_typeof(e) <> 'object'
           or (select count(*) from jsonb_object_keys(e)) <> 2
           or jsonb_typeof(e -> 'name') <> 'string'
           or jsonb_typeof(e -> 'value') <> 'string'
           or char_length(btrim(e ->> 'name')) not between 1 and 40
           or char_length(btrim(e ->> 'value')) not between 1 and 120
     );
$$;
revoke all on function private.valid_specifications(jsonb) from public, anon;
grant execute on function private.valid_specifications(jsonb) to authenticated;

alter table public.listings
  add column specifications jsonb not null default '[]'::jsonb
    check (private.valid_specifications(specifications)),
  -- Digital products are checked by staff before they go live. Their text
  -- changes wait for approval, so they don't take specifications for now.
  add constraint listings_specs_not_digital check (department <> 'digital' or specifications = '[]'::jsonb);

-- ---------------------------------------------------------------------
-- 2. Product location
-- ---------------------------------------------------------------------
alter table public.listings
  add column city text check (city is null or char_length(btrim(city)) between 2 and 80);

grant insert (specifications, city) on public.listings to authenticated;
grant update (specifications, city) on public.listings to authenticated;

-- Same function and parameters as 0004; only the city filter changed:
-- a product's own city wins, otherwise its store's city.
create or replace function public.search_listings(
  q             text    default null,
  dept          text    default null,
  category_slug text    default null,
  min_price     bigint  default null,
  max_price     bigint  default null,
  cond          text    default null,
  city          text    default null,
  sort          text    default 'relevance'
)
returns table (listing_id uuid, sort_position bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with words as (
    select replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') as w
    from unnest(regexp_split_to_array(lower(trim(coalesce(search_listings.q, ''))), '\s+')) as w
    where w <> ''
    limit 8
  ),
  matches as (
    select
      l.id,
      l.price_minor,
      l.created_at,
      (select count(*) from words where lower(l.title) like '%' || words.w || '%') * 10
        + case when (select count(*) from words) > 0
                    and lower(l.title) like (select w from words limit 1) || '%' then 5 else 0 end
        as rank
    from public.listings l
    join public.stores s on s.id = l.store_id
    join public.categories c on c.id = l.category_id
    left join public.categories parent on parent.id = c.parent_id
    where l.status = 'active'
      and s.status = 'active'
      and (search_listings.dept is null or l.department::text = search_listings.dept)
      and (search_listings.category_slug is null or c.slug = search_listings.category_slug or parent.slug = search_listings.category_slug)
      and (search_listings.min_price is null or l.price_minor >= search_listings.min_price)
      and (search_listings.max_price is null or l.price_minor <= search_listings.max_price)
      and (search_listings.cond is null or l.condition::text = search_listings.cond)
      and (search_listings.city is null or lower(coalesce(l.city, s.city)) = lower(search_listings.city))
      and not exists (
        select 1 from words
        where lower(concat_ws(' ', l.title, l.description, c.name, parent.name, s.name))
              not like '%' || words.w || '%'
      )
  )
  select
    id as listing_id,
    row_number() over (
      order by
        case when search_listings.sort = 'price-asc'  then price_minor end asc,
        case when search_listings.sort = 'price-desc' then price_minor end desc,
        case when search_listings.sort = 'relevance'  then rank end desc,
        created_at desc
    ) as sort_position
  from matches
  order by sort_position
  limit 200;
$$;

-- Cities people can filter by: store cities and product cities of live products.
create function public.listing_cities()
returns table (city text)
language sql stable security invoker set search_path = ''
as $$
  select distinct btrim(coalesce(l.city, s.city))
    from public.listings l
    join public.stores s on s.id = l.store_id
   where l.status = 'active' and s.status = 'active'
     and coalesce(l.city, s.city) is not null and btrim(coalesce(l.city, s.city)) <> ''
   order by 1
   limit 300;
$$;
revoke all on function public.listing_cities() from public;
grant execute on function public.listing_cities() to anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Product reports
-- ---------------------------------------------------------------------
create table public.listing_reports (
  id          uuid primary key default gen_random_uuid(),
  listing_id  uuid not null references public.listings (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason      text not null check (reason in ('prohibited_item', 'scam', 'counterfeit', 'wrong_category', 'offensive', 'other')),
  details     text check (char_length(details) <= 500),
  status      text not null default 'open' check (status in ('open', 'removed', 'dismissed')),
  created_at  timestamptz not null default now()
);
-- One open report per person per product
create unique index listing_reports_one_open on public.listing_reports (listing_id, reporter_id) where status = 'open';
create index listing_reports_open_idx on public.listing_reports (created_at) where status = 'open';
alter table public.listing_reports enable row level security;
create policy "Reporters see their own product reports" on public.listing_reports
  for select to authenticated using (reporter_id = (select auth.uid()));
revoke all on public.listing_reports from anon, authenticated;
grant select on public.listing_reports to authenticated;

create function public.report_listing(target uuid, report_reason text, report_details text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  l  record;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if report_reason not in ('prohibited_item', 'scam', 'counterfeit', 'wrong_category', 'offensive', 'other') then
    raise exception 'INVALID_REASON' using errcode = 'check_violation';
  end if;
  select li.id, s.owner_id into l
    from public.listings li join public.stores s on s.id = li.store_id
   where li.id = target and li.status = 'active' and s.status = 'active';
  if not found then raise exception 'LISTING_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if l.owner_id = me then raise exception 'OWN_LISTING' using errcode = 'check_violation'; end if;
  if (select count(*) from public.listing_reports where reporter_id = me and created_at > now() - interval '1 day') >= 10 then
    raise exception 'TOO_MANY' using errcode = 'check_violation';
  end if;
  insert into public.listing_reports (listing_id, reporter_id, reason, details)
  values (target, me, report_reason, nullif(left(btrim(coalesce(report_details, '')), 500), ''))
  on conflict (listing_id, reporter_id) where status = 'open' do nothing;
end;
$$;

-- Staff queue: one row per reported product, most reported first
create function public.staff_listing_reports()
returns table (listing_id uuid, title text, listing_slug text, store_name text, store_slug text,
               reports bigint, reasons text[], details text[], first_reported timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return query
  select l.id, l.title, l.slug, s.name, s.slug,
         count(*), array_agg(distinct r.reason), array_remove(array_agg(r.details), null), min(r.created_at)
    from public.listing_reports r
    join public.listings l on l.id = r.listing_id
    join public.stores s on s.id = l.store_id
   where r.status = 'open'
   group by l.id, l.title, l.slug, s.name, s.slug
   order by count(*) desc, min(r.created_at)
   limit 200;
end;
$$;

-- Remove the product (the owner is told why) or dismiss its reports
create function public.staff_decide_listing_report(target uuid, decision text, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  if decision not in ('remove', 'dismiss') then raise exception 'INVALID_DECISION' using errcode = 'check_violation'; end if;
  if decision = 'remove' then
    perform public.admin_set_listing_removed(target, true, reason);   -- checks the reason, notifies, logs
    update public.listing_reports set status = 'removed' where listing_id = target and status = 'open';
  else
    perform private.require_reason(reason);
    update public.listing_reports set status = 'dismissed' where listing_id = target and status = 'open';
    perform private.log_admin_action('listing.reports_dismissed', 'listing', target,
      (select title from public.listings where id = target), reason);
  end if;
end;
$$;

revoke all on function public.report_listing(uuid, text, text) from public, anon;
grant execute on function public.report_listing(uuid, text, text) to authenticated;
revoke all on function public.staff_listing_reports() from public, anon;
grant execute on function public.staff_listing_reports() to authenticated;
revoke all on function public.staff_decide_listing_report(uuid, text, text) from public, anon;
grant execute on function public.staff_decide_listing_report(uuid, text, text) to authenticated;
