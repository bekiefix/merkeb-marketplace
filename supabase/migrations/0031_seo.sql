-- =====================================================================
-- MARZENEB — Migration 0031: search-engine friendliness (SEO)
-- Run once in Supabase → SQL Editor (after 0029).
-- Does not depend on 0030 (social feed); the two can run in any order.
--
--  • search_terms: what people search for on Marzeneb (counts only —
--    no user, no address), used for sellers' keyword ideas and the
--    admin SEO page
--  • seo_keyword_ideas(): keyword suggestions for a listing
--  • admin_seo_overview(): top searches, searches with no results,
--    listings that need better titles, descriptions or photos
-- =====================================================================

create table public.search_terms (
  term          text primary key check (char_length(term) between 2 and 80),
  searches      integer not null default 0,
  zero_results  integer not null default 0,   -- how many of those searches found nothing
  last_results  integer not null default 0,
  first_seen    timestamptz not null default now(),
  last_seen     timestamptz not null default now()
);
create index search_terms_popular_idx on public.search_terms (searches desc);

alter table public.search_terms enable row level security;
create policy "Staff read search terms" on public.search_terms for select to authenticated using (private.is_moderator());
revoke all on public.search_terms from anon, authenticated;
grant select on public.search_terms to authenticated;

-- Lower-case, single spaces, no punctuation at the ends
create function private.normalize_term(q text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(left(trim(both ' .,;:!?"''-' from regexp_replace(lower(coalesce(q, '')), '\s+', ' ', 'g')), 80), '');
$$;

-- Called by the search page (visitors too). Only counts are kept.
create function public.log_search(q text, result_count integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare t text := private.normalize_term(q);
begin
  if t is null or char_length(t) < 2 or t !~ '[[:alpha:]]' then return; end if;
  insert into public.search_terms as s (term, searches, zero_results, last_results)
  values (t, 1, case when coalesce(result_count, 0) = 0 then 1 else 0 end, greatest(0, coalesce(result_count, 0)))
  on conflict (term) do update
    set searches = s.searches + 1,
        zero_results = s.zero_results + case when coalesce(result_count, 0) = 0 then 1 else 0 end,
        last_results = greatest(0, coalesce(result_count, 0)),
        last_seen = now();
end;
$$;

-- Words that say nothing on their own (English + common Amharic/Oromo fillers)
create function private.seo_stopword(w text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select char_length(w) < 3
      or w ~ '^[0-9]+$'
      or w = any (array['the','and','for','with','new','used','from','your','you','our','are','this','that','all','best','good',
                        'sale','buy','sell','price','birr','etb','brand','quality','free','very','more','less','only',
                        'ጋር','እና','ላይ','ውስጥ','ነው','fi','kan','irra','keessa']);
$$;

-- Keyword ideas while writing a listing:
--   'search'   = people searched this on Marzeneb (with how often)
--   'category' = words that sellers in the same category use in their titles
create function public.seo_keyword_ideas(category integer, title_text text)
returns table (keyword text, source text, searches integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  words text[];
  cat_name text;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  select lower(name) into cat_name from public.categories where id = category;
  select coalesce(array_agg(distinct w), '{}') into words
    from regexp_split_to_table(lower(coalesce(title_text, '') || ' ' || coalesce(cat_name, '')), '[^[:alnum:]]+') w
   where not private.seo_stopword(w);

  return query
  with from_search as (
    select s.term as k, 'search'::text as src, s.searches as n
      from public.search_terms s
     where s.searches >= 2
       and s.last_results >= 0
       and exists (select 1 from unnest(words) w where s.term like '%' || w || '%')
     order by s.searches desc
     limit 15
  ),
  from_titles as (
    select w as k, 'category'::text as src, count(*)::integer as n
      from public.listings l,
           regexp_split_to_table(lower(l.title), '[^[:alnum:]]+') w
     where l.category_id = category and l.status = 'active'
       and not private.seo_stopword(w)
       and not (w = any (words))
     group by w
    having count(*) >= 2
     order by count(*) desc
     limit 10
  )
  select fs.k, fs.src, fs.n from from_search fs
  union all
  select ft.k, ft.src, ft.n from from_titles ft where ft.k not in (select fs2.k from from_search fs2);
end;
$$;

create function public.admin_seo_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  return jsonb_build_object(
    'top', coalesce((select jsonb_agg(x) from (
        select term, searches, last_results from public.search_terms
         where last_seen > now() - interval '90 days' order by searches desc limit 30) x), '[]'::jsonb),
    'zero', coalesce((select jsonb_agg(x) from (
        select term, searches, zero_results from public.search_terms
         where last_results = 0 and last_seen > now() - interval '90 days' order by searches desc limit 30) x), '[]'::jsonb),
    'weak', coalesce((select jsonb_agg(x) from (
        select l.id, l.title, l.slug, s.slug as store_slug, s.name as store_name,
               char_length(coalesce(l.description, '')) as description_length,
               (select count(*) from public.listing_images i where i.listing_id = l.id) as photos
          from public.listings l join public.stores s on s.id = l.store_id
         where l.status = 'active' and s.status = 'active'
           and (char_length(l.title) < 15
                or char_length(coalesce(l.description, '')) < 80
                or not exists (select 1 from public.listing_images i where i.listing_id = l.id))
         order by l.created_at desc limit 50) x), '[]'::jsonb),
    'counts', jsonb_build_object(
        'listings', (select count(*) from public.listings l join public.stores s on s.id = l.store_id where l.status = 'active' and s.status = 'active'),
        'stores', (select count(*) from public.stores where status = 'active'),
        'categories', (select count(*) from public.categories where is_active),
        'terms', (select count(*) from public.search_terms))
  );
end;
$$;

revoke execute on function public.log_search(text, integer) from public;
grant execute on function public.log_search(text, integer) to anon, authenticated;
revoke execute on function public.seo_keyword_ideas(integer, text) from public, anon;
grant execute on function public.seo_keyword_ideas(integer, text) to authenticated;
revoke execute on function public.admin_seo_overview() from public, anon;
grant execute on function public.admin_seo_overview() to authenticated;
