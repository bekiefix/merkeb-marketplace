-- =====================================================================
-- MARZENEB — Migration 0046: Local (Ethiopia) or Global marketplace
-- Run once in Supabase → SQL Editor, after 0045. Safe to run again.
--
--  • LOCAL (default): Marzeneb works in Ethiopia only, everything in Birr.
--    Visitors from other countries can look around but can't buy.
--  • GLOBAL: the admin switches countries on one by one. Sellers stay in
--    Ethiopia and keep their prices in Birr; buyers abroad also see an
--    approximate price in their own currency (rates typed by the admin).
--    Buying from abroad needs a LIVE payment gateway (Chapa, Stripe or
--    PayPal with its keys set). Without one, the site shows
--    "PROTOTYPE — payment method not configured" and blocks foreign checkout.
--  • Ethiopia is always on.
-- =====================================================================

create table if not exists public.market_settings (
  id          boolean primary key default true check (id),
  mode        text not null default 'local' check (mode in ('local', 'global')),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null
);
insert into public.market_settings (id) values (true) on conflict do nothing;
alter table public.market_settings enable row level security;
revoke all on public.market_settings from anon, authenticated;

create table if not exists public.market_countries (
  code        char(2) primary key check (code ~ '^[A-Z]{2}$'),
  enabled     boolean not null default false,
  updated_at  timestamptz not null default now()
);
insert into public.market_countries (code, enabled) values ('ET', true) on conflict (code) do update set enabled = true;
alter table public.market_countries enable row level security;
revoke all on public.market_countries from anon, authenticated;

create table if not exists public.market_rates (
  currency     char(3) primary key check (currency ~ '^[A-Z]{3}$' and currency <> 'ETB'),
  etb_per_unit numeric(14, 4) not null check (etb_per_unit > 0 and etb_per_unit < 1000000),
  updated_at   timestamptz not null default now()
);
alter table public.market_rates enable row level security;
revoke all on public.market_rates from anon, authenticated;

-- What every page needs (read with the publishable key, cached by the app)
create or replace function public.market_info()
returns table (mode text, open_countries text[], live_gateways text[], rates jsonb, updated_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select m.mode,
         array(select c.code::text from public.market_countries c where c.enabled order by c.code),
         array(select g.name from public.payment_gateways g where g.enabled and g.mode = 'live' order by g.sort),
         coalesce((select jsonb_object_agg(r.currency, r.etb_per_unit) from public.market_rates r), '{}'::jsonb),
         m.updated_at
    from public.market_settings m where m.id;
$$;
revoke all on function public.market_info() from public;
grant execute on function public.market_info() to anon, authenticated;

create or replace function public.admin_set_market_mode(new_mode text, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if new_mode not in ('local', 'global') then raise exception 'INVALID_MODE' using errcode = 'check_violation'; end if;
  update public.market_settings set mode = new_mode, updated_at = now(), updated_by = auth.uid() where id;
  perform private.log_admin_action('market.mode', 'settings', null, case when new_mode = 'global' then 'Global' else 'Local (Ethiopia)' end, why);
end;
$$;
revoke all on function public.admin_set_market_mode(text, text) from public, anon;
grant execute on function public.admin_set_market_mode(text, text) to authenticated;

create or replace function public.admin_set_country(country text, turn_on boolean, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  why text;
  c   text := upper(trim(coalesce(country, '')));
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if c !~ '^[A-Z]{2}$' then raise exception 'INVALID_COUNTRY' using errcode = 'check_violation'; end if;
  if c = 'ET' and not coalesce(turn_on, false) then raise exception 'ETHIOPIA_ALWAYS_ON' using errcode = 'check_violation'; end if;
  insert into public.market_countries (code, enabled, updated_at) values (c, coalesce(turn_on, false), now())
  on conflict (code) do update set enabled = excluded.enabled, updated_at = now();
  update public.market_settings set updated_at = now() where id;
  perform private.log_admin_action(case when turn_on then 'market.country_on' else 'market.country_off' end, 'settings', null, c, why);
end;
$$;
revoke all on function public.admin_set_country(text, boolean, text) from public, anon;
grant execute on function public.admin_set_country(text, boolean, text) to authenticated;

-- new_rate = how many birr one unit costs (e.g. USD 155.5). null removes it.
create or replace function public.admin_set_rate(cur text, new_rate numeric, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  why text;
  c   text := upper(trim(coalesce(cur, '')));
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if c !~ '^[A-Z]{3}$' or c = 'ETB' then raise exception 'INVALID_CURRENCY' using errcode = 'check_violation'; end if;
  if new_rate is null then
    delete from public.market_rates where currency = c;
  else
    if new_rate <= 0 or new_rate >= 1000000 then raise exception 'INVALID_RATE' using errcode = 'check_violation'; end if;
    insert into public.market_rates (currency, etb_per_unit, updated_at) values (c, new_rate, now())
    on conflict (currency) do update set etb_per_unit = excluded.etb_per_unit, updated_at = now();
  end if;
  update public.market_settings set updated_at = now() where id;
  perform private.log_admin_action('market.rate', 'settings', null, c, why, jsonb_build_object('etb_per_unit', new_rate));
end;
$$;
revoke all on function public.admin_set_rate(text, numeric, text) from public, anon;
grant execute on function public.admin_set_rate(text, numeric, text) to authenticated;

-- Orders remember the buyer's country (for the admin's records)
alter table public.orders add column if not exists buyer_country char(2) check (buyer_country ~ '^[A-Z]{2}$');

create or replace function public.set_order_country(target uuid, country text)
returns void
language sql security definer set search_path = ''
as $$
  update public.orders set buyer_country = upper(country)
   where id = target and buyer_id = auth.uid() and buyer_country is null
     and upper(coalesce(country, '')) ~ '^[A-Z]{2}$' and created_at > now() - interval '30 minutes';
$$;
revoke all on function public.set_order_country(uuid, text) from public, anon;
grant execute on function public.set_order_country(uuid, text) to authenticated;
