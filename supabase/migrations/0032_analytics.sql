-- =====================================================================
-- MARZENEB — Migration 0032: analytics (read-only reports)
-- Run once in Supabase → SQL Editor, after 0031.
--
--  • page_views: Marzeneb's own privacy-friendly visit counter.
--      No cookies, no names, no IP addresses — only a visitor code that
--      changes every day, the page, where the visit came from, the kind
--      of device and the country. Kept 400 days.
--  • admin_analytics(): the whole marketplace (money hidden from
--    moderators)
--  • seller_analytics(): one store, for its owner
--  • live_visitors(): people on the site in the last 5 minutes
--
-- All report functions only READ. Nothing here changes orders or money.
-- Days are counted in Ethiopian time (Africa/Addis_Ababa).
-- =====================================================================

create table public.page_views (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  visitor     text not null check (visitor ~ '^[0-9a-f]{16,64}$'),   -- daily-changing code
  path        text not null check (char_length(path) between 1 and 200),
  kind        text not null check (kind in ('home', 'department', 'category', 'store', 'listing', 'search', 'cart', 'checkout', 'help', 'feed', 'other')),
  store_id    uuid references public.stores (id) on delete set null,
  listing_id  uuid references public.listings (id) on delete set null,
  entry       boolean not null default false,                       -- first page of the visit
  source      text check (char_length(source) <= 60),               -- google, telegram, direct …
  device      text check (device in ('mobile', 'tablet', 'desktop')),
  country     text check (country ~ '^[A-Z]{2}$')
);
create index page_views_at_idx on public.page_views (at);
create index page_views_store_idx on public.page_views (store_id, at) where store_id is not null;
create index page_views_listing_idx on public.page_views (listing_id, at) where listing_id is not null;

alter table public.page_views enable row level security;   -- no policies: only the report functions read it
revoke all on public.page_views from anon, authenticated;

-- Called by the website's server for each page a person (not a robot) opens.
create function public.record_page_view(
  p_visitor text, p_path text, p_entry boolean, p_source text, p_device text, p_country text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_path text := left(split_part(split_part(coalesce(p_path, ''), '?', 1), '#', 1), 200);
  parts text[];
  v_kind text;
  v_store uuid;
  v_listing uuid;
begin
  if p_visitor !~ '^[0-9a-f]{16,64}$' or clean_path !~ '^/' then return; end if;
  parts := regexp_split_to_array(trim(both '/' from clean_path), '/');
  if clean_path = '/' then v_kind := 'home';
  elsif parts[1] = 'd' then v_kind := 'department';
  elsif parts[1] = 'c' then v_kind := 'category';
  elsif parts[1] = 'search' then v_kind := 'search';
  elsif parts[1] = 'cart' then v_kind := 'cart';
  elsif parts[1] = 'checkout' then v_kind := 'checkout';
  elsif parts[1] = 'help' and coalesce(parts[2], '') <> 'tickets' then v_kind := 'help';
  elsif parts[1] in ('feed', 'posts', 'u') then v_kind := 'feed';
  elsif parts[1] = 'store' and array_length(parts, 1) = 2 then
    v_kind := 'store';
    select id into v_store from public.stores where slug = parts[2];
  elsif parts[1] = 'store' and array_length(parts, 1) = 3 then
    v_kind := 'listing';
    select l.id, l.store_id into v_listing, v_store
      from public.listings l join public.stores s on s.id = l.store_id
     where s.slug = parts[2] and l.slug = parts[3];
  elsif parts[1] in ('wishlist', 'r') then v_kind := 'other';
  else
    return; -- private pages (account, seller, admin, orders, messages …) are never counted
  end if;

  insert into public.page_views (visitor, path, kind, store_id, listing_id, entry, source, device, country)
  values (p_visitor, clean_path, v_kind, v_store, v_listing, coalesce(p_entry, false),
          nullif(left(lower(regexp_replace(coalesce(p_source, ''), '[^a-zA-Z0-9._-]', '', 'g')), 60), ''),
          case when p_device in ('mobile', 'tablet', 'desktop') then p_device end,
          case when upper(coalesce(p_country, '')) ~ '^[A-Z]{2}$' and upper(p_country) <> 'XX' then upper(p_country) end);

  -- Keep the table small: now and then forget visits older than 400 days
  if random() < 0.001 then
    delete from public.page_views where at < now() - interval '400 days';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Shared pieces
-- ---------------------------------------------------------------------
create function private.an_start(d date) returns timestamptz
language sql immutable set search_path = '' as $$ select (d::timestamp at time zone 'Africa/Addis_Ababa') $$;

-- A sale = a seller order that was paid (in any later state, not cancelled)
create function private.an_sold(s text) returns boolean
language sql immutable set search_path = '' as $$ select s in ('paid', 'processing', 'shipped', 'delivered', 'completed') $$;

create function private.an_pct(part numeric, whole numeric) returns numeric
language sql immutable set search_path = '' as $$ select case when coalesce(whole, 0) = 0 then null else round(100.0 * part / whole, 1) end $$;

-- Headline numbers for one period (optionally one store)
create function private.an_kpis(f timestamptz, t timestamptz, p_store uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with sales as (
    select so.id, so.subtotal_minor, so.commission_minor, coalesce(so.refunded_minor, 0) as refunded_minor, o.buyer_id, o.service_fee_minor, o.id as order_id
      from public.seller_orders so join public.orders o on o.id = so.order_id
     where so.created_at >= f and so.created_at < t and private.an_sold(so.status::text)
       and (p_store is null or so.store_id = p_store)
  ),
  views as (
    select * from public.page_views pv
     where pv.at >= f and pv.at < t
       and (p_store is null or pv.store_id = p_store)
  )
  select jsonb_build_object(
    'gmv',          (select coalesce(sum(subtotal_minor), 0) from sales),
    'orders',       (select count(*) from sales),
    'buyers',       (select count(distinct buyer_id) from sales),
    'aov',          (select case when count(*) > 0 then round(avg(subtotal_minor)) end from sales),
    'commission',   (select coalesce(sum(commission_minor), 0) from sales),
    'service_fees', (select coalesce(sum(service_fee_minor), 0) from (select distinct order_id, service_fee_minor from sales) x),
    'refunds',      (select coalesce(sum(refunded_minor), 0) from sales),
    'cancelled',    (select count(*) from public.seller_orders so where so.created_at >= f and so.created_at < t and so.status = 'cancelled'
                       and (p_store is null or so.store_id = p_store)),
    'visitors',     (select count(distinct visitor) from views),
    'page_views',   (select count(*) from views),
    'listing_views',(select count(*) from views where kind = 'listing'),
    'conversion',   private.an_pct((select count(distinct buyer_id) from sales), (select count(distinct visitor) from views)),
    'new_users',    case when p_store is null then (select count(*) from public.profiles p where p.created_at >= f and p.created_at < t) end,
    'new_stores',   case when p_store is null then (select count(*) from public.stores s where s.created_at >= f and s.created_at < t) end,
    'new_listings', (select count(*) from public.listings l where l.created_at >= f and l.created_at < t and (p_store is null or l.store_id = p_store))
  );
$$;

-- One row per day (or per week for long ranges)
create function private.an_series(from_date date, to_date date, p_store uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with params as (select case when to_date - from_date > 120 then 7 else 1 end as step),
  buckets as (
    select d::date as day, (d::date + (select step from params)) as next_day
      from generate_series(from_date::timestamp, to_date::timestamp, make_interval(days => (select step from params))) d
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'day', b.day,
    'gmv', (select coalesce(sum(so.subtotal_minor), 0) from public.seller_orders so
             where so.created_at >= private.an_start(b.day) and so.created_at < private.an_start(least(b.next_day, to_date + 1))
               and private.an_sold(so.status::text) and (p_store is null or so.store_id = p_store)),
    'orders', (select count(*) from public.seller_orders so
             where so.created_at >= private.an_start(b.day) and so.created_at < private.an_start(least(b.next_day, to_date + 1))
               and private.an_sold(so.status::text) and (p_store is null or so.store_id = p_store)),
    'visitors', (select count(distinct visitor) from public.page_views pv
             where pv.at >= private.an_start(b.day) and pv.at < private.an_start(least(b.next_day, to_date + 1))
               and (p_store is null or pv.store_id = p_store)),
    'page_views', (select count(*) from public.page_views pv
             where pv.at >= private.an_start(b.day) and pv.at < private.an_start(least(b.next_day, to_date + 1))
               and (p_store is null or pv.store_id = p_store)),
    'signups', case when p_store is null then (select count(*) from public.profiles p
             where p.created_at >= private.an_start(b.day) and p.created_at < private.an_start(least(b.next_day, to_date + 1))) end
  ) order by b.day), '[]'::jsonb)
  from buckets b;
$$;

-- Traffic: sources, devices, countries, kinds of pages, hours, top pages
create function private.an_traffic(f timestamptz, t timestamptz, p_store uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with v as (
    select * from public.page_views pv where pv.at >= f and pv.at < t and (p_store is null or pv.store_id = p_store)
  )
  select jsonb_build_object(
    'sources', coalesce((select jsonb_agg(x order by x.visits desc) from (
        select coalesce(source, 'direct') as name, count(*) as visits from v where entry or p_store is not null
         group by 1 order by 2 desc limit 12) x), '[]'::jsonb),
    'devices', coalesce((select jsonb_agg(x order by x.visits desc) from (
        select coalesce(device, 'unknown') as name, count(distinct visitor) as visits from v group by 1) x), '[]'::jsonb),
    'countries', coalesce((select jsonb_agg(x order by x.visits desc) from (
        select coalesce(country, '??') as name, count(distinct visitor) as visits from v group by 1 order by 2 desc limit 12) x), '[]'::jsonb),
    'kinds', coalesce((select jsonb_agg(x order by x.visits desc) from (
        select kind as name, count(*) as visits from v group by 1) x), '[]'::jsonb),
    'hours', coalesce((select jsonb_agg(x order by x.hour) from (
        select h as hour, (select count(*) from v where extract(hour from v.at at time zone 'Africa/Addis_Ababa') = h) as visits
          from generate_series(0, 23) h) x), '[]'::jsonb),
    'pages', coalesce((select jsonb_agg(x order by x.views desc) from (
        select path, count(*) as views, count(distinct visitor) as visitors from v group by path order by 2 desc limit 15) x), '[]'::jsonb),
    'funnel', jsonb_build_array(
        jsonb_build_object('step', 'visited', 'count', (select count(distinct visitor) from v)),
        jsonb_build_object('step', 'viewed_listing', 'count', (select count(distinct visitor) from v where kind = 'listing')),
        jsonb_build_object('step', 'opened_cart', 'count', case when p_store is null then (select count(distinct visitor) from v where kind = 'cart') end),
        jsonb_build_object('step', 'opened_checkout', 'count', case when p_store is null then (select count(distinct visitor) from v where kind = 'checkout') end),
        jsonb_build_object('step', 'paid', 'count', (select count(distinct o.buyer_id) from public.seller_orders so join public.orders o on o.id = so.order_id
                                                   where so.created_at >= f and so.created_at < t and private.an_sold(so.status::text)
                                                     and (p_store is null or so.store_id = p_store))))
  );
$$;

-- Sales broken down: departments, categories, stores, listings, cities, statuses, payment
create function private.an_sales(f timestamptz, t timestamptz, p_store uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with items as (
    select oi.*, so.store_id, so.status as so_status, o.ship_city, o.buyer_id
      from public.order_items oi
      join public.seller_orders so on so.id = oi.seller_order_id
      join public.orders o on o.id = so.order_id
     where so.created_at >= f and so.created_at < t and private.an_sold(so.status::text)
       and (p_store is null or so.store_id = p_store)
  )
  select jsonb_build_object(
    'departments', coalesce((select jsonb_agg(x order by x.gmv desc) from (
        select department::text as name, sum(line_total_minor) as gmv, sum(quantity) as units, count(distinct seller_order_id) as orders
          from items group by 1) x), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(x order by x.gmv desc) from (
        select c.name, sum(i.line_total_minor) as gmv, sum(i.quantity) as units
          from items i join public.listings l on l.id = i.listing_id join public.categories c on c.id = l.category_id
         group by c.name order by 2 desc limit 10) x), '[]'::jsonb),
    'stores', case when p_store is null then coalesce((select jsonb_agg(x order by x.gmv desc) from (
        select s.name, s.slug, sum(i.line_total_minor) as gmv, count(distinct i.seller_order_id) as orders
          from items i join public.stores s on s.id = i.store_id group by s.name, s.slug order by 3 desc limit 10) x), '[]'::jsonb) end,
    'listings', coalesce((select jsonb_agg(x order by x.gmv desc) from (
        select i.listing_id as id, max(i.title) as title, sum(i.line_total_minor) as gmv, sum(i.quantity) as units,
               (select count(*) from public.page_views pv where pv.listing_id = i.listing_id and pv.at >= f and pv.at < t) as views
          from items i group by i.listing_id order by 3 desc limit 10) x), '[]'::jsonb),
    'cities', coalesce((select jsonb_agg(x order by x.orders desc) from (
        select coalesce(nullif(initcap(trim(ship_city)), ''), 'Not given') as name, count(distinct seller_order_id) as orders, sum(line_total_minor) as gmv
          from items group by 1 order by 2 desc limit 10) x), '[]'::jsonb),
    'statuses', coalesce((select jsonb_agg(x order by x.orders desc) from (
        select so.status::text as name, count(*) as orders from public.seller_orders so
         where so.created_at >= f and so.created_at < t and (p_store is null or so.store_id = p_store) group by 1) x), '[]'::jsonb),
    'payment_modes', coalesce((select jsonb_agg(x order by x.orders desc) from (
        select o.payment_mode as name, count(distinct so.id) as orders, sum(so.subtotal_minor) as gmv
          from public.seller_orders so join public.orders o on o.id = so.order_id
         where so.created_at >= f and so.created_at < t and private.an_sold(so.status::text) and (p_store is null or so.store_id = p_store)
         group by 1) x), '[]'::jsonb),
    'payment_methods', coalesce((select jsonb_agg(x order by x.orders desc) from (
        select coalesce(gc.gateway, so.direct_method, 'other') as name, count(distinct so.id) as orders
          from public.seller_orders so
          join public.orders o on o.id = so.order_id
          left join lateral (select g.gateway from public.gateway_checkouts g where g.order_id = o.id and g.status = 'paid' limit 1) gc on true
         where so.created_at >= f and so.created_at < t and private.an_sold(so.status::text) and (p_store is null or so.store_id = p_store)
         group by 1 order by 2 desc limit 10) x), '[]'::jsonb),
    'repeat_buyers', (select private.an_pct(count(*) filter (where n > 1), count(*)) from (select buyer_id, count(distinct seller_order_id) n from items group by buyer_id) b)
  );
$$;

-- Everything else on the marketplace: listings, delivery, referrals, support, reviews, search, promotions
create function private.an_marketplace(f timestamptz, t timestamptz, show_money boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'listings_by_department', coalesce((select jsonb_agg(x order by x.count desc) from (
        select department::text as name, count(*) as count from public.listings where status = 'active' group by 1) x), '[]'::jsonb),
    'listings_by_status', coalesce((select jsonb_agg(x order by x.count desc) from (
        select status::text as name, count(*) as count from public.listings group by 1) x), '[]'::jsonb),
    'stores', jsonb_build_object(
        'active', (select count(*) from public.stores where status = 'active'),
        'verified', (select count(*) from public.stores where status = 'active' and verification_status = 'verified'),
        'selling', (select count(distinct so.store_id) from public.seller_orders so where so.created_at >= f and so.created_at < t and private.an_sold(so.status::text))),
    'store_cities', coalesce((select jsonb_agg(x order by x.count desc) from (
        select coalesce(nullif(initcap(trim(city)), ''), 'Not given') as name, count(*) as count from public.stores where status = 'active' group by 1 order by 2 desc limit 10) x), '[]'::jsonb),
    'users', jsonb_build_object(
        'total', (select count(*) from public.profiles),
        'sellers', (select count(distinct owner_id) from public.stores),
        'active_buyers', (select count(distinct o.buyer_id) from public.orders o where o.created_at >= f and o.created_at < t)),
    'delivery', jsonb_build_object(
        'by_status', coalesce((select jsonb_agg(x order by x.count desc) from (
            select status as name, count(*) as count from public.deliveries where opened_at >= f and opened_at < t group by 1) x), '[]'::jsonb),
        'avg_hours', (select round(avg(extract(epoch from (delivered_at - opened_at)) / 3600)::numeric, 1) from public.deliveries
                       where delivered_at is not null and opened_at >= f and opened_at < t),
        'fees', case when show_money then (select coalesce(sum(fee_minor), 0) from public.deliveries where status in ('delivered', 'completed') and opened_at >= f and opened_at < t) end,
        'couriers_approved', (select count(*) from public.couriers where status = 'approved')),
    'referrals', jsonb_build_object(
        'points_awarded', (select coalesce(sum(points), 0) from public.referral_points where points > 0 and created_at >= f and created_at < t),
        'by_kind', coalesce((select jsonb_agg(x order by x.points desc) from (
            select kind as name, sum(points) as points from public.referral_points where points > 0 and created_at >= f and created_at < t group by 1) x), '[]'::jsonb),
        'withdrawals', (select count(*) from public.referral_withdrawals where created_at >= f and created_at < t),
        'withdrawn', case when show_money then (select coalesce(sum(amount_minor), 0) from public.referral_withdrawals where created_at >= f and created_at < t and status = 'paid') end),
    'support', jsonb_build_object(
        'disputes_opened', (select count(*) from public.disputes where created_at >= f and created_at < t),
        'disputes_resolved', (select count(*) from public.disputes where resolved_at >= f and resolved_at < t),
        'tickets_opened', (select count(*) from public.support_tickets where created_at >= f and created_at < t),
        'tickets_closed', (select count(*) from public.support_tickets where closed_at >= f and closed_at < t),
        'ticket_categories', coalesce((select jsonb_agg(x order by x.count desc) from (
            select category::text as name, count(*) as count from public.support_tickets where created_at >= f and created_at < t group by 1) x), '[]'::jsonb)),
    'reviews', jsonb_build_object(
        'count', (select count(*) from public.reviews where created_at >= f and created_at < t),
        'average', (select round(avg(rating)::numeric, 2) from public.reviews where created_at >= f and created_at < t),
        'stars', coalesce((select jsonb_agg(x order by x.stars desc) from (
            select s as stars, (select count(*) from public.reviews r where r.rating = s and r.created_at >= f and r.created_at < t) as count
              from generate_series(1, 5) s) x), '[]'::jsonb)),
    'search', jsonb_build_object(
        'top', coalesce((select jsonb_agg(x) from (select term as name, searches as count from public.search_terms order by searches desc limit 10) x), '[]'::jsonb),
        'zero', coalesce((select jsonb_agg(x) from (select term as name, searches as count from public.search_terms where last_results = 0 order by searches desc limit 10) x), '[]'::jsonb),
        'zero_share', (select private.an_pct(sum(zero_results), sum(searches)) from public.search_terms)),
    'promotions', jsonb_build_object(
        'active', (select count(*) from public.promotions where status = 'active'),
        'paid', (select count(*) from public.promotions where paid_at >= f and paid_at < t),
        'revenue', case when show_money then (select coalesce(sum(price_minor), 0) from public.promotions where paid_at >= f and paid_at < t) end,
        'impressions', (select coalesce(sum(impressions), 0) from public.promotions where starts_at < t and coalesce(ends_at, now()) >= f),
        'clicks', (select coalesce(sum(clicks), 0) from public.promotions where starts_at < t and coalesce(ends_at, now()) >= f))
  );
$$;

-- Money fields removed for people who must not see them
create function private.an_hide_money(j jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select j - 'gmv' - 'aov' - 'commission' - 'service_fees' - 'refunds';
$$;

-- ---------------------------------------------------------------------
-- The report functions
-- ---------------------------------------------------------------------
create function public.admin_analytics(from_date date, to_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  show_money boolean := private.is_admin();
  len integer;
  f timestamptz; t timestamptz; pf timestamptz;
  cur jsonb; prev jsonb; sales jsonb; series jsonb; prev_series jsonb;
begin
  if not (private.is_admin() or private.is_moderator()) then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  if from_date is null or to_date is null or to_date < from_date or to_date - from_date > 800 then
    raise exception 'INVALID_RANGE' using errcode = 'check_violation';
  end if;
  len := to_date - from_date + 1;
  f := private.an_start(from_date); t := private.an_start(to_date + 1); pf := private.an_start(from_date - len);
  cur := private.an_kpis(f, t, null);
  prev := private.an_kpis(pf, f, null);
  sales := private.an_sales(f, t, null);
  series := private.an_series(from_date, to_date, null);
  prev_series := private.an_series(from_date - len, from_date - 1, null);
  if not show_money then
    cur := private.an_hide_money(cur);
    prev := private.an_hide_money(prev);
    series := (select coalesce(jsonb_agg(s - 'gmv' order by s->>'day'), '[]'::jsonb) from jsonb_array_elements(series) s);
    prev_series := (select coalesce(jsonb_agg(s - 'gmv' order by s->>'day'), '[]'::jsonb) from jsonb_array_elements(prev_series) s);
    -- keep counts, drop money from the breakdowns
    sales := (select jsonb_object_agg(k, case when jsonb_typeof(v) = 'array'
                then (select coalesce(jsonb_agg(e - 'gmv'), '[]'::jsonb) from jsonb_array_elements(v) e) else v end)
                from jsonb_each(sales) as x(k, v));
  end if;
  return jsonb_build_object(
    'range', jsonb_build_object('from', from_date, 'to', to_date, 'days', len, 'step', case when len > 121 then 'week' else 'day' end),
    'money', show_money,
    'kpis', cur, 'previous', prev,
    'series', series,
    'previous_series', prev_series,
    'sales', sales,
    'traffic', private.an_traffic(f, t, null),
    'marketplace', private.an_marketplace(f, t, show_money),
    'live', (select count(distinct visitor) from public.page_views where at > now() - interval '5 minutes')
  );
end;
$$;

create function public.seller_analytics(from_date date, to_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  my_store uuid;
  len integer;
  f timestamptz; t timestamptz; pf timestamptz;
begin
  select id into my_store from public.stores where owner_id = auth.uid();
  if my_store is null then raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if from_date is null or to_date is null or to_date < from_date or to_date - from_date > 800 then
    raise exception 'INVALID_RANGE' using errcode = 'check_violation';
  end if;
  len := to_date - from_date + 1;
  f := private.an_start(from_date); t := private.an_start(to_date + 1); pf := private.an_start(from_date - len);
  return jsonb_build_object(
    'range', jsonb_build_object('from', from_date, 'to', to_date, 'days', len, 'step', case when len > 121 then 'week' else 'day' end),
    'money', true,
    'kpis', private.an_kpis(f, t, my_store),
    'previous', private.an_kpis(pf, f, my_store),
    'series', private.an_series(from_date, to_date, my_store),
    'previous_series', private.an_series(from_date - len, from_date - 1, my_store),
    'sales', private.an_sales(f, t, my_store),
    'traffic', private.an_traffic(f, t, my_store),
    'listings', coalesce((select jsonb_agg(x order by x.views desc) from (
        select l.id, l.title, l.slug, l.status::text as status,
               (select count(*) from public.page_views pv where pv.listing_id = l.id and pv.at >= f and pv.at < t) as views,
               (select count(distinct pv.visitor) from public.page_views pv where pv.listing_id = l.id and pv.at >= f and pv.at < t) as visitors,
               (select count(distinct oi.seller_order_id) from public.order_items oi join public.seller_orders so on so.id = oi.seller_order_id
                 where oi.listing_id = l.id and so.created_at >= f and so.created_at < t and private.an_sold(so.status::text)) as orders,
               (select coalesce(sum(oi.line_total_minor), 0) from public.order_items oi join public.seller_orders so on so.id = oi.seller_order_id
                 where oi.listing_id = l.id and so.created_at >= f and so.created_at < t and private.an_sold(so.status::text)) as gmv,
               (select count(*) from public.cart_items c where c.listing_id = l.id) as in_carts,
               l.review_count, case when l.review_count > 0 then round(l.rating_sum::numeric / l.review_count, 1) end as rating
          from public.listings l where l.store_id = my_store and l.status <> 'removed'
         order by 5 desc limit 100) x), '[]'::jsonb),
    'reviews', jsonb_build_object(
        'count', (select count(*) from public.reviews r where r.store_id = my_store and r.created_at >= f and r.created_at < t),
        'average', (select round(avg(r.rating)::numeric, 2) from public.reviews r where r.store_id = my_store and r.created_at >= f and r.created_at < t),
        'stars', coalesce((select jsonb_agg(x order by x.stars desc) from (
            select s as stars, (select count(*) from public.reviews r where r.store_id = my_store and r.rating = s and r.created_at >= f and r.created_at < t) as count
              from generate_series(1, 5) s) x), '[]'::jsonb)),
    'live', (select count(distinct visitor) from public.page_views where store_id = my_store and at > now() - interval '5 minutes')
  );
end;
$$;

create function public.live_visitors()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare my_store uuid;
begin
  if private.is_admin() or private.is_moderator() then
    return jsonb_build_object(
      'visitors', (select count(distinct visitor) from public.page_views where at > now() - interval '5 minutes'),
      'pages', coalesce((select jsonb_agg(x) from (select path, count(distinct visitor) as visitors from public.page_views
                 where at > now() - interval '5 minutes' group by path order by 2 desc limit 10) x), '[]'::jsonb));
  end if;
  select id into my_store from public.stores where owner_id = auth.uid();
  if my_store is null then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'visitors', (select count(distinct visitor) from public.page_views where store_id = my_store and at > now() - interval '5 minutes'),
    'pages', coalesce((select jsonb_agg(x) from (select path, count(distinct visitor) as visitors from public.page_views
               where store_id = my_store and at > now() - interval '5 minutes' group by path order by 2 desc limit 10) x), '[]'::jsonb));
end;
$$;

revoke execute on function public.record_page_view(text, text, boolean, text, text, text) from public;
grant execute on function public.record_page_view(text, text, boolean, text, text, text) to anon, authenticated;
revoke execute on function public.admin_analytics(date, date) from public, anon;
grant execute on function public.admin_analytics(date, date) to authenticated;
revoke execute on function public.seller_analytics(date, date) from public, anon;
grant execute on function public.seller_analytics(date, date) to authenticated;
revoke execute on function public.live_visitors() from public, anon;
grant execute on function public.live_visitors() to authenticated;
