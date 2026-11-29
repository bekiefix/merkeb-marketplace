-- =====================================================================
-- MERKEB — Migration 0004: search and filters
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0003.
--
-- public.search_listings(...) returns the IDs of matching ACTIVE
-- listings in the requested order. It runs with the caller's own
-- permissions (security invoker), so all row-level security rules
-- still apply — drafts and suspended stores never appear.
--
-- (Parameters are written as search_listings.<name> so they can never be
--  confused with table columns of the same name, e.g. stores.city.)
--
-- Works with any language (English, Amharic, Afaan Oromoo, Arabic,
-- French): every word typed must appear somewhere in the title,
-- description, category name or store name (partial words match).
-- =====================================================================

-- Faster partial-word matching on large catalogs.
create extension if not exists pg_trgm with schema extensions;
create index if not exists listings_title_trgm_idx
  on public.listings using gin (title extensions.gin_trgm_ops);

create function public.search_listings(
  q             text    default null,   -- search words
  dept          text    default null,   -- 'physical' | 'digital' | 'service'
  category_slug text    default null,   -- includes its subcategories
  min_price     bigint  default null,   -- santim
  max_price     bigint  default null,   -- santim
  cond          text    default null,   -- 'new' | 'used' | 'refurbished'
  city          text    default null,   -- store city
  sort          text    default 'relevance'  -- 'relevance' | 'newest' | 'price-asc' | 'price-desc'
)
returns table (listing_id uuid, sort_position bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with words as (
    -- split the search into words; escape LIKE wildcards so "%" and "_" are literal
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
      -- relevance: words found in the title count most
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
      and (search_listings.city is null or lower(s.city) = lower(search_listings.city))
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

revoke all on function public.search_listings(text, text, text, bigint, bigint, text, text, text) from public;
grant execute on function public.search_listings(text, text, text, bigint, bigint, text, text, text) to anon, authenticated;
