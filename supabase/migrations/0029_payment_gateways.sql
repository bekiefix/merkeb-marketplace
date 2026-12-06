-- =====================================================================
-- MARZENEB — Migration 0029: real payment gateways (Chapa, Stripe, PayPal)
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0028.
--
-- How a payment is trusted:
--   1. The buyer (or seller, for promotions) starts a checkout. The DATABASE
--      works out the amount and currency — the browser can't change them.
--   2. The buyer pays on the gateway's own page.
--   3. The Marzeneb server asks the gateway (with the secret key) whether the
--      payment really succeeded, then reports it here together with a
--      SERVER SECRET that only the server knows. Without that secret nobody
--      can mark anything paid — not even a signed-in user.
--   4. Amount and currency must match exactly; each checkout is paid once.
--   A payment that arrives after the order was cancelled is marked
--   "needs refund" for the admin.
--
-- Gateway secret keys live in Cloudflare secrets, never in the database.
-- After running this file, set the server secret (see docs/RUNNING-MARZENEB.md):
--   select private.set_payment_server_secret('<the same value as PAYMENT_SERVER_SECRET>');
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Gateways (admin switches them on/off; keys are Cloudflare secrets)
-- ---------------------------------------------------------------------
create table public.payment_gateways (
  name         text primary key check (name in ('chapa', 'stripe', 'paypal')),
  enabled      boolean not null default false,
  mode         text not null default 'test' check (mode in ('test', 'live')),
  etb_per_usd  numeric(10, 4) check (etb_per_usd > 0),     -- PayPal charges in US dollars
  sort         smallint not null default 0,
  updated_at   timestamptz not null default now(),
  updated_by   uuid references auth.users (id) on delete set null
);
insert into public.payment_gateways (name, sort, etb_per_usd) values ('chapa', 1, null), ('stripe', 2, null), ('paypal', 3, 160);
alter table public.payment_gateways enable row level security;
create policy "Everyone sees which gateways exist" on public.payment_gateways for select to anon, authenticated using (true);
revoke all on public.payment_gateways from anon, authenticated;
grant select (name, enabled, mode, etb_per_usd, sort) on public.payment_gateways to anon, authenticated;

create function private.any_gateway_enabled()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.payment_gateways where enabled); $$;
revoke all on function private.any_gateway_enabled() from public, anon, authenticated;

-- "Pay through Marzeneb" is possible with test payments or an enabled gateway
create or replace function private.keep_payment_mode_possible()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.payment_mode = 'platform' and not new.test_payments_enabled and not private.any_gateway_enabled() then
    new.payment_mode := 'direct';
  end if;
  return new;
end;
$$;

-- Switching the last gateway off moves the site back to "pay each other"
create function private.recheck_payment_mode()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.platform_settings set updated_at = now() where id;
  return null;
end;
$$;
create trigger payment_gateways_recheck after update of enabled on public.payment_gateways
  for each statement execute function private.recheck_payment_mode();

create or replace function public.admin_update_payment_settings(
  new_mode text, new_commission_bps integer, new_service_fee_bps integer, new_service_fee_fixed bigint, reason text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  why  text;
  old  public.platform_settings%rowtype;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if new_mode not in ('platform', 'direct')
     or new_commission_bps is null or new_commission_bps not between 0 and 3000
     or new_service_fee_bps is null or new_service_fee_bps not between 0 and 2000
     or new_service_fee_fixed is null or new_service_fee_fixed not between 0 and 100000 then
    raise exception 'INVALID_SETTING' using errcode = 'check_violation';
  end if;
  select * into old from public.platform_settings where id for update;
  if new_mode = 'platform' and not old.test_payments_enabled and not private.any_gateway_enabled() then
    raise exception 'GATEWAY_NOT_CONFIGURED' using errcode = 'check_violation';
  end if;
  update public.platform_settings
     set payment_mode = new_mode, commission_bps = new_commission_bps, service_fee_bps = new_service_fee_bps,
         service_fee_fixed_minor = new_service_fee_fixed, updated_at = now(), updated_by = auth.uid()
   where id;
  perform private.log_admin_action('payment_settings_changed', 'settings', null, 'Payment settings', why,
    jsonb_build_object(
      'before', jsonb_build_object('mode', old.payment_mode, 'commission_bps', old.commission_bps,
                                   'service_fee_bps', old.service_fee_bps, 'service_fee_fixed_minor', old.service_fee_fixed_minor),
      'after',  jsonb_build_object('mode', new_mode, 'commission_bps', new_commission_bps,
                                   'service_fee_bps', new_service_fee_bps, 'service_fee_fixed_minor', new_service_fee_fixed)));
end;
$$;

-- ADMIN: switch a gateway on/off, test/live, PayPal rate.
-- (The app only lets admins switch ON a gateway whose keys are set in Cloudflare.)
create function public.admin_update_gateway(gateway text, is_enabled boolean, new_mode text, new_etb_per_usd numeric, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  why text;
  old public.payment_gateways%rowtype;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  select * into old from public.payment_gateways where name = gateway for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  if new_mode not in ('test', 'live') or (gateway = 'paypal' and (new_etb_per_usd is null or new_etb_per_usd <= 0)) then
    raise exception 'INVALID_SETTING' using errcode = 'check_violation';
  end if;
  update public.payment_gateways
     set enabled = is_enabled, mode = new_mode,
         etb_per_usd = case when gateway = 'paypal' then new_etb_per_usd else etb_per_usd end,
         updated_at = now(), updated_by = auth.uid()
   where name = gateway;
  perform private.log_admin_action('gateway_updated', 'settings', null, gateway, why,
    jsonb_build_object('before', jsonb_build_object('enabled', old.enabled, 'mode', old.mode, 'etb_per_usd', old.etb_per_usd),
                       'after', jsonb_build_object('enabled', is_enabled, 'mode', new_mode, 'etb_per_usd', new_etb_per_usd)));
end;
$$;
revoke all on function public.admin_update_gateway(text, boolean, text, numeric, text) from public, anon;
grant execute on function public.admin_update_gateway(text, boolean, text, numeric, text) to authenticated;

-- ---------------------------------------------------------------------
-- 2. The server secret (only its SHA-256 is stored)
-- ---------------------------------------------------------------------
create table private.payment_server_secret (
  id          boolean primary key default true check (id),
  secret_hash text not null,
  set_at      timestamptz not null default now()
);
alter table private.payment_server_secret enable row level security;   -- no policies: functions only
revoke all on private.payment_server_secret from public, anon, authenticated;

-- Run in the SQL Editor only (nobody else can call it)
create function private.set_payment_server_secret(secret text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if secret is null or char_length(secret) < 32 then raise exception 'SECRET_TOO_SHORT'; end if;
  insert into private.payment_server_secret (id, secret_hash) values (true, encode(sha256(convert_to(secret, 'UTF8')), 'hex'))
  on conflict (id) do update set secret_hash = excluded.secret_hash, set_at = now();
end;
$$;
revoke all on function private.set_payment_server_secret(text) from public, anon, authenticated;

create function private.check_server_secret(secret text)
returns void language plpgsql stable security definer set search_path = ''
as $$
declare h text;
begin
  select secret_hash into h from private.payment_server_secret where id;
  if h is null or secret is null or encode(sha256(convert_to(secret, 'UTF8')), 'hex') <> h then
    raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke all on function private.check_server_secret(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Checkouts (one per attempt; its id is the reference sent to the gateway)
-- ---------------------------------------------------------------------
alter table public.payments drop constraint payments_provider_check;
alter table public.payments add constraint payments_provider_check check (provider in ('mock', 'chapa', 'stripe', 'paypal'));

create table public.gateway_checkouts (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('order', 'promotion')),
  order_id         uuid references public.orders (id) on delete cascade,
  payment_id       uuid references public.payments (id) on delete cascade,
  promotion_id     uuid references public.promotions (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  gateway          text not null check (gateway in ('chapa', 'stripe', 'paypal')),
  mode             text not null check (mode in ('test', 'live')),
  amount_minor     bigint not null check (amount_minor > 0),     -- what the gateway must collect, in its currency
  currency         char(3) not null,
  etb_amount_minor bigint not null check (etb_amount_minor > 0),
  status           text not null default 'started' check (status in ('started', 'paid', 'paid_late', 'refunded')),
  gateway_session  text check (char_length(gateway_session) <= 200),
  paid_at          timestamptz,
  refund_note      text check (char_length(refund_note) <= 500),
  created_at       timestamptz not null default now(),
  check ((kind = 'order' and order_id is not null and payment_id is not null) or (kind = 'promotion' and promotion_id is not null))
);
create index gateway_checkouts_user_idx on public.gateway_checkouts (user_id, created_at desc);
create index gateway_checkouts_late_idx on public.gateway_checkouts (status) where status = 'paid_late';
alter table public.gateway_checkouts enable row level security;
create policy "Owners and admins see checkouts" on public.gateway_checkouts for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));
revoke all on public.gateway_checkouts from anon, authenticated;
grant select on public.gateway_checkouts to authenticated;

-- Start: the database decides the amount
create function public.start_gateway_checkout(checkout_kind text, target uuid, gateway text)
returns table (checkout_id uuid, amount_minor bigint, currency text, etb_amount_minor bigint, mode text, title text, cancel_path text, done_path text)
language plpgsql security definer set search_path = ''
as $$
declare
  me    uuid := auth.uid();
  g     public.payment_gateways%rowtype;
  ord   record;
  pay   record;
  pr    record;
  etb   bigint;
  v_order uuid;
  v_payment uuid;
  v_promo uuid;
  v_title text;
  v_cancel text;
  v_done text;
  amt   bigint;
  cur   text;
  new_id uuid;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  select * into g from public.payment_gateways where name = gateway;
  if not found or not g.enabled then raise exception 'GATEWAY_OFF' using errcode = 'check_violation'; end if;

  if checkout_kind = 'order' then
    perform private.expire_stale_orders();
    select * into ord from public.orders o where o.id = target and o.buyer_id = me for update;
    if not found or ord.status <> 'pending_payment' or ord.payment_mode <> 'platform' then
      raise exception 'ORDER_NOT_PAYABLE' using errcode = 'check_violation';
    end if;
    select * into pay from public.payments p where p.order_id = ord.id and p.status = 'initiated' order by p.created_at desc limit 1;
    if not found then
      insert into public.payments (order_id, provider, provider_reference, amount_minor)
      values (ord.id, gateway, gateway || '_' || replace(gen_random_uuid()::text, '-', ''), ord.total_minor)
      returning * into pay;
    end if;
    etb := ord.total_minor;
    v_order := ord.id; v_payment := pay.id;
    v_title := 'Marzeneb order ' || ord.order_number;
    v_cancel := '/orders/' || ord.id; v_done := '/orders/' || ord.id || '?paid=1';
    -- paying on the gateway can take a while: keep the items reserved a bit longer
    update public.orders set expires_at = greatest(expires_at, now() + interval '30 minutes') where id = ord.id;
  elsif checkout_kind = 'promotion' then
    select p.*, l.title as listing_title into pr
      from public.promotions p join public.listings l on l.id = p.listing_id
     where p.id = target and private.owns_store(p.store_id) for update of p;
    if not found or pr.status <> 'pending_payment' then raise exception 'PROMOTION_CLOSED' using errcode = 'check_violation'; end if;
    etb := pr.price_minor;
    v_promo := pr.id;
    v_title := 'Marzeneb promotion: ' || left(pr.listing_title, 60);
    v_cancel := '/seller/promotions/' || pr.id || '/pay'; v_done := '/seller/promotions?paid=1';
  else
    raise exception 'UNKNOWN_KIND' using errcode = 'check_violation';
  end if;

  if gateway = 'paypal' then
    cur := 'USD';
    amt := greatest(1, round(etb::numeric / g.etb_per_usd));    -- santim ÷ (birr per dollar) = cents
  else
    cur := 'ETB';
    amt := etb;
  end if;

  insert into public.gateway_checkouts (kind, order_id, payment_id, promotion_id, user_id, gateway, mode, amount_minor, currency, etb_amount_minor)
  values (checkout_kind, v_order, v_payment, v_promo, me, gateway, g.mode, amt, cur, etb)
  returning id into new_id;

  return query select new_id, amt, cur, etb, g.mode, v_title, v_cancel, v_done;
end;
$$;
revoke all on function public.start_gateway_checkout(text, uuid, text) from public, anon;
grant execute on function public.start_gateway_checkout(text, uuid, text) to authenticated;

-- Settle: called by the SERVER after it verified the payment with the gateway
create function public.settle_gateway_checkout(server_secret text, target_checkout uuid, gateway text, session_ref text,
                                               paid_amount_minor bigint, paid_currency text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  c    public.gateway_checkouts%rowtype;
  ord  record;
  pr   record;
  late boolean := false;
begin
  perform private.check_server_secret(server_secret);
  select * into c from public.gateway_checkouts where id = target_checkout for update;
  if not found or c.gateway <> settle_gateway_checkout.gateway then raise exception 'CHECKOUT_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if c.status <> 'started' then return c.status; end if;      -- already handled (webhook + return both arrive)
  if paid_amount_minor is distinct from c.amount_minor or upper(paid_currency) is distinct from c.currency then
    raise exception 'AMOUNT_MISMATCH' using errcode = 'check_violation';
  end if;

  if c.kind = 'order' then
    select * into ord from public.orders where id = c.order_id for update;
    if ord.status <> 'pending_payment' or ord.total_minor <> c.etb_amount_minor
       or not exists (select 1 from public.payments where id = c.payment_id and status = 'initiated') then
      late := true;
    else
      update public.payments set status = 'cancelled' where order_id = ord.id and status = 'initiated' and id <> c.payment_id;
      update public.payments
         set status = 'succeeded', provider = c.gateway, provider_reference = c.gateway || ':' || left(coalesce(session_ref, c.id::text), 150)
       where id = c.payment_id;
      insert into public.payment_events (payment_id, provider_event_id, event_type)
      values (c.payment_id, c.gateway || ':' || c.id, 'payment.succeeded') on conflict (provider_event_id) do nothing;
      update public.orders set status = 'paid', paid_at = now() where id = ord.id;
      update public.seller_orders set status = 'paid' where order_id = ord.id and status = 'awaiting_payment';
    end if;
  else
    select * into pr from public.promotions where id = c.promotion_id for update;
    if pr.status <> 'pending_payment'
       or exists (select 1 from public.promotions x where x.listing_id = pr.listing_id and x.status = 'active') then
      late := true;
    else
      update public.promotions
         set status = 'active', paid_at = now(), starts_at = now(), ends_at = now() + make_interval(days => pr.days),
             pay_method = c.gateway, pay_reference = left(coalesce(session_ref, c.id::text), 60)
       where id = pr.id;
    end if;
  end if;

  update public.gateway_checkouts
     set status = case when late then 'paid_late' else 'paid' end, gateway_session = left(session_ref, 200), paid_at = now()
   where id = c.id;
  if late then
    perform private.notify(c.user_id, 'payment_late', '⚠️ Your payment arrived late',
      'We received your payment after the order or promotion had closed. Marzeneb will refund it.', '/account');
  end if;
  return case when late then 'paid_late' else 'paid' end;
end;
$$;
revoke all on function public.settle_gateway_checkout(text, uuid, text, text, bigint, text) from public;
grant execute on function public.settle_gateway_checkout(text, uuid, text, text, bigint, text) to anon, authenticated;

-- The server reads a checkout to verify it (also needs the secret: webhooks have no user)
create function public.server_get_checkout(server_secret text, target_checkout uuid)
returns table (id uuid, gateway text, mode text, amount_minor bigint, currency text, status text, kind text, done_path text, cancel_path text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.check_server_secret(server_secret);
  return query
  select c.id, c.gateway, c.mode, c.amount_minor, c.currency::text, c.status, c.kind,
         case when c.kind = 'order' then '/orders/' || c.order_id || '?paid=1' else '/seller/promotions?paid=1' end,
         case when c.kind = 'order' then '/orders/' || c.order_id else '/seller/promotions/' || c.promotion_id || '/pay' end
    from public.gateway_checkouts c where c.id = target_checkout;
end;
$$;
revoke all on function public.server_get_checkout(text, uuid) from public;
grant execute on function public.server_get_checkout(text, uuid) to anon, authenticated;

-- ADMIN: late payments → refund by hand in the gateway dashboard, then mark here
create function public.admin_mark_checkout_refunded(target_checkout uuid, note text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(note);
  update public.gateway_checkouts set status = 'refunded', refund_note = left(why, 500) where id = target_checkout and status = 'paid_late';
  if not found then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  perform private.log_admin_action('late_payment_refunded', 'order', target_checkout, 'Gateway checkout', why);
end;
$$;
revoke all on function public.admin_mark_checkout_refunded(uuid, text) from public, anon;
grant execute on function public.admin_mark_checkout_refunded(uuid, text) to authenticated;
