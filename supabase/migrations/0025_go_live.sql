-- =====================================================================
-- MARZENEB — Migration 0025: going live
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0024.
--
--  • Simulated ("test") payments are OFF unless switched on for a test
--    database. While they are off and no payment gateway is connected,
--    "Pay through Marzeneb" can't be used: the marketplace runs in
--    "pay each other" mode. Nobody can mark an order or promotion paid
--    with the test functions on the live site.
--  • Promotions are paid to Marzeneb's own telebirr / bank account; the
--    seller types the transaction number and an admin confirms.
--  • Courier ID cards: after approve/reject only the last 4 digits are
--    kept (the app deletes the ID photo).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Test payments and the payment gateway
-- ---------------------------------------------------------------------
alter table public.platform_settings
  add column test_payments_enabled boolean not null default false,
  -- set by the developer once a real gateway integration (e.g. Chapa) is built
  add column gateway_name text check (gateway_name in ('chapa', 'stripe', 'telebirr'));

-- Without test payments or a gateway, "pay through Marzeneb" is impossible
create function private.keep_payment_mode_possible()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.payment_mode = 'platform' and not new.test_payments_enabled and new.gateway_name is null then
    new.payment_mode := 'direct';
  end if;
  return new;
end;
$$;
create trigger platform_settings_mode_possible before insert or update on public.platform_settings
  for each row execute function private.keep_payment_mode_possible();
update public.platform_settings set updated_at = now() where id;  -- applies the rule now (live site → "pay each other")

drop function public.payment_settings();
create function public.payment_settings()
returns table (payment_mode text, commission_bps integer, service_fee_bps integer, service_fee_fixed_minor bigint,
               updated_at timestamptz, test_payments_enabled boolean, gateway_name text)
language sql stable security definer set search_path = ''
as $$
  select s.payment_mode, s.commission_bps, s.service_fee_bps, s.service_fee_fixed_minor, s.updated_at,
         s.test_payments_enabled, s.gateway_name
    from public.platform_settings s where s.id;
$$;
revoke all on function public.payment_settings() from public;
grant execute on function public.payment_settings() to anon, authenticated;

-- The admin switch now refuses "pay through Marzeneb" without a gateway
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
  if not private.is_admin() then
    raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  why := private.require_reason(reason);
  if new_mode not in ('platform', 'direct')
     or new_commission_bps is null or new_commission_bps not between 0 and 3000
     or new_service_fee_bps is null or new_service_fee_bps not between 0 and 2000
     or new_service_fee_fixed is null or new_service_fee_fixed not between 0 and 100000 then
    raise exception 'INVALID_SETTING' using errcode = 'check_violation';
  end if;
  select * into old from public.platform_settings where id for update;
  if new_mode = 'platform' and not old.test_payments_enabled and old.gateway_name is null then
    raise exception 'GATEWAY_NOT_CONFIGURED' using errcode = 'check_violation';
  end if;
  update public.platform_settings
     set payment_mode = new_mode, commission_bps = new_commission_bps, service_fee_bps = new_service_fee_bps,
         service_fee_fixed_minor = new_service_fee_fixed, updated_at = now(), updated_by = auth.uid()
   where id;
  perform private.log_admin_action(
    'payment_settings_changed', 'settings', null, 'Payment settings', why,
    jsonb_build_object(
      'before', jsonb_build_object('mode', old.payment_mode, 'commission_bps', old.commission_bps,
                                   'service_fee_bps', old.service_fee_bps, 'service_fee_fixed_minor', old.service_fee_fixed_minor),
      'after',  jsonb_build_object('mode', new_mode, 'commission_bps', new_commission_bps,
                                   'service_fee_bps', new_service_fee_bps, 'service_fee_fixed_minor', new_service_fee_fixed)));
end;
$$;

create function private.test_payments_on()
returns boolean language sql stable security definer set search_path = ''
as $$ select s.test_payments_enabled from public.platform_settings s where s.id; $$;
revoke all on function private.test_payments_on() from public, anon, authenticated;

-- The simulated payment functions only work when test payments are on.
-- (The original functions move to the private schema and are wrapped.)
alter function public.mock_payment_event(uuid, text, text) set schema private;
revoke all on function private.mock_payment_event(uuid, text, text) from public, anon, authenticated;
create function public.mock_payment_event(target_payment uuid, event_kind text, event_id text)
returns text language plpgsql security definer set search_path = ''
as $$
begin
  if not private.test_payments_on() then
    raise exception 'TEST_PAYMENTS_DISABLED' using errcode = 'insufficient_privilege';
  end if;
  return private.mock_payment_event(target_payment, event_kind, event_id);
end;
$$;
revoke all on function public.mock_payment_event(uuid, text, text) from public, anon;
grant execute on function public.mock_payment_event(uuid, text, text) to authenticated;

alter function public.mock_promotion_payment(uuid, boolean) set schema private;
revoke all on function private.mock_promotion_payment(uuid, boolean) from public, anon, authenticated;
create function public.mock_promotion_payment(target_promotion uuid, succeeded boolean)
returns text language plpgsql security definer set search_path = ''
as $$
begin
  if not private.test_payments_on() then
    raise exception 'TEST_PAYMENTS_DISABLED' using errcode = 'insufficient_privilege';
  end if;
  return private.mock_promotion_payment(target_promotion, succeeded);
end;
$$;
revoke all on function public.mock_promotion_payment(uuid, boolean) from public, anon;
grant execute on function public.mock_promotion_payment(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Marzeneb's own accounts (where sellers pay for promotions)
-- ---------------------------------------------------------------------
create table public.marzeneb_payment_accounts (
  id              uuid primary key default gen_random_uuid(),
  method          text not null check (method in ('telebirr', 'cbe', 'cbe_birr', 'awash', 'dashen', 'abyssinia',
                                                  'coop', 'oromia', 'amhara', 'mpesa', 'other')),
  provider_name   text check (char_length(provider_name) <= 60),
  account_name    text not null check (char_length(account_name) between 2 and 80),
  account_number  text not null check (account_number ~ '^[0-9+][0-9 -]{3,39}$'),
  created_at      timestamptz not null default now(),
  check (method <> 'other' or char_length(btrim(coalesce(provider_name, ''))) >= 2),
  unique (method, account_number)
);
alter table public.marzeneb_payment_accounts enable row level security;
create policy "Signed-in people see Marzeneb's accounts" on public.marzeneb_payment_accounts for select to authenticated using (true);
revoke all on public.marzeneb_payment_accounts from anon, authenticated;
grant select on public.marzeneb_payment_accounts to authenticated;

alter table public.admin_audit_log drop constraint admin_audit_log_target_type_check;
alter table public.admin_audit_log add constraint admin_audit_log_target_type_check
  check (target_type in ('user', 'store', 'listing', 'review', 'report', 'voucher', 'dispute', 'verification', 'order',
                         'settings', 'courier', 'delivery', 'promotion'));

create function public.admin_add_marzeneb_account(method text, account_name text, account_number text, provider_name text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare new_id uuid;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  if method is distinct from 'other' then provider_name := null; end if;
  insert into public.marzeneb_payment_accounts (method, provider_name, account_name, account_number)
  values (method, nullif(btrim(coalesce(provider_name, '')), ''), btrim(account_name),
          regexp_replace(btrim(account_number), '\s+', ' ', 'g'))
  returning id into new_id;
  perform private.log_admin_action('marzeneb_account_added', 'settings', new_id, method || ' ' || account_number, 'Account for promotion payments');
  return new_id;
exception
  when unique_violation then raise exception 'ACCOUNT_EXISTS' using errcode = 'check_violation';
  when check_violation then raise exception 'INVALID_ACCOUNT' using errcode = 'check_violation';
end;
$$;

create function public.admin_remove_marzeneb_account(target_account uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare a public.marzeneb_payment_accounts%rowtype;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  delete from public.marzeneb_payment_accounts where id = target_account returning * into a;
  if not found then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  perform private.log_admin_action('marzeneb_account_removed', 'settings', a.id, a.method || ' ' || a.account_number, 'Account removed');
end;
$$;
revoke all on function public.admin_add_marzeneb_account(text, text, text, text) from public, anon;
revoke all on function public.admin_remove_marzeneb_account(uuid) from public, anon;
grant execute on function public.admin_add_marzeneb_account(text, text, text, text) to authenticated;
grant execute on function public.admin_remove_marzeneb_account(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Promotions paid to Marzeneb's account, confirmed by an admin
-- ---------------------------------------------------------------------
alter table public.promotions
  add column pay_method       text check (char_length(pay_method) <= 40),
  add column pay_reference    text check (char_length(pay_reference) <= 60),
  add column pay_reported_at  timestamptz,
  add column review_note      text check (char_length(review_note) <= 1000),
  add column reviewed_by      uuid references auth.users (id) on delete set null;

-- Unpaid promotions are cancelled after 24 hours (30 minutes in test mode);
-- a reported payment waits for the admin.
create or replace function private.tidy_promotions(target_listing uuid default null)
returns void
language sql security definer set search_path = ''
as $$
  update public.promotions set status = 'ended'
   where status = 'active' and ends_at <= now()
     and (target_listing is null or listing_id = target_listing);
  update public.promotions set status = 'cancelled'
   where status = 'pending_payment' and pay_reported_at is null
     and created_at < now() - case when private.test_payments_on() then interval '30 minutes' else interval '24 hours' end
     and (target_listing is null or listing_id = target_listing);
$$;

create function public.seller_report_promotion_payment(target_promotion uuid, paid_with text, reference text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  pr  public.promotions%rowtype;
  ref text := regexp_replace(btrim(coalesce(reference, '')), '\s+', ' ', 'g');
begin
  select * into pr from public.promotions where id = target_promotion for update;
  if not found or not private.owns_store(pr.store_id) then raise exception 'PROMOTION_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if pr.status <> 'pending_payment' then raise exception 'PROMOTION_CLOSED' using errcode = 'check_violation'; end if;
  if not exists (select 1 from public.marzeneb_payment_accounts a where a.method = paid_with) then
    raise exception 'INVALID_METHOD' using errcode = 'check_violation';
  end if;
  if ref !~ '^[A-Za-z0-9][A-Za-z0-9 ./_#-]{3,59}$' then raise exception 'INVALID_REFERENCE' using errcode = 'check_violation'; end if;
  update public.promotions
     set pay_method = paid_with, pay_reference = ref, pay_reported_at = now(), review_note = null
   where id = pr.id;
  return 'reported';
end;
$$;

-- ADMIN: the money arrived → the promotion starts now
create function public.admin_confirm_promotion_payment(target_promotion uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  pr    public.promotions%rowtype;
  owner uuid;
  title text;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  select * into pr from public.promotions where id = target_promotion for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  if pr.status <> 'pending_payment' then raise exception 'PROMOTION_CLOSED' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.promotions x where x.listing_id = pr.listing_id and x.status = 'active') then
    raise exception 'ALREADY_PROMOTED' using errcode = 'check_violation';
  end if;
  update public.promotions
     set status = 'active', paid_at = now(), starts_at = now(), ends_at = now() + make_interval(days => pr.days),
         reviewed_by = auth.uid(), review_note = null
   where id = pr.id;
  select s.owner_id, l.title into owner, title
    from public.stores s join public.listings l on l.id = pr.listing_id where s.id = pr.store_id;
  perform private.log_admin_action('promotion_payment_confirmed', 'promotion', pr.id, title,
    'Payment received' || coalesce(' (ref. ' || pr.pay_reference || ')', ''),
    jsonb_build_object('price_minor', pr.price_minor, 'method', pr.pay_method));
  perform private.notify(owner, 'promotion_active', '📣 Your promotion is live',
    '“' || title || '” is promoted for ' || pr.days || ' days. Payment received.', '/seller/promotions');
  return 'active';
end;
$$;

-- ADMIN: the money did NOT arrive → the seller can fix the reference
create function public.admin_reject_promotion_payment(target_promotion uuid, reason text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  pr    public.promotions%rowtype;
  why   text;
  owner uuid;
  title text;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  select * into pr from public.promotions where id = target_promotion for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  if pr.status <> 'pending_payment' or pr.pay_reported_at is null then raise exception 'PROMOTION_CLOSED' using errcode = 'check_violation'; end if;
  -- the seller gets another 24 hours to fix it
  update public.promotions set pay_reported_at = null, review_note = why, reviewed_by = auth.uid(), created_at = now() where id = pr.id;
  select s.owner_id, l.title into owner, title
    from public.stores s join public.listings l on l.id = pr.listing_id where s.id = pr.store_id;
  perform private.log_admin_action('promotion_payment_rejected', 'promotion', pr.id, title, why);
  perform private.notify(owner, 'promotion_payment_rejected', '⚠️ Promotion payment not found', why, '/seller/promotions/' || pr.id || '/pay');
  return 'rejected';
end;
$$;

-- ADMIN: list of promotion payments to check
create function public.admin_promotion_payments(max_rows integer default 100)
returns table (promotion_id uuid, store_name text, listing_title text, days smallint, price_minor bigint,
               pay_method text, pay_reference text, pay_reported_at timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return query
  select pr.id, s.name, l.title, pr.days, pr.price_minor, pr.pay_method, pr.pay_reference, pr.pay_reported_at, pr.created_at
    from public.promotions pr
    join public.stores s on s.id = pr.store_id
    join public.listings l on l.id = pr.listing_id
   where pr.status = 'pending_payment' and pr.pay_reported_at is not null
   order by pr.pay_reported_at
   limit greatest(1, least(coalesce(max_rows, 100), 500));
end;
$$;

revoke all on function public.seller_report_promotion_payment(uuid, text, text) from public, anon;
revoke all on function public.admin_confirm_promotion_payment(uuid) from public, anon;
revoke all on function public.admin_reject_promotion_payment(uuid, text) from public, anon;
revoke all on function public.admin_promotion_payments(integer) from public, anon;
grant execute on function public.seller_report_promotion_payment(uuid, text, text) to authenticated;
grant execute on function public.admin_confirm_promotion_payment(uuid) to authenticated;
grant execute on function public.admin_reject_promotion_payment(uuid, text) to authenticated;
grant execute on function public.admin_promotion_payments(integer) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Courier ID cards: keep only the last 4 digits after the decision
-- ---------------------------------------------------------------------
alter table public.couriers
  alter column id_number drop not null,
  alter column id_card_path drop not null,
  add column id_last4 text check (char_length(id_last4) <= 4);

-- Staff call this after deleting the ID photo (approve / reject)
create function public.staff_forget_courier_id(target_user uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  update public.couriers
     set id_last4 = coalesce(right(id_number, 4), id_last4), id_number = null, id_card_path = null
   where user_id = target_user and status in ('approved', 'rejected', 'suspended');
end;
$$;
revoke all on function public.staff_forget_courier_id(uuid) from public, anon;
grant execute on function public.staff_forget_courier_id(uuid) to authenticated;

create or replace function public.delivery_courier_card(target_delivery uuid)
returns table (courier_id uuid, full_name text, phone text, city text, vehicle text, id_last4 text, photo_path text,
               rating_sum integer, rating_count integer, deliveries_done integer,
               payout_method text, payout_provider_name text, payout_account_name text, payout_account_number text)
language sql stable security definer set search_path = ''
as $$
  select c.user_id, c.full_name, c.phone, c.city, c.vehicle, coalesce(c.id_last4, right(c.id_number, 4)), c.photo_path,
         c.rating_sum, c.rating_count, c.deliveries_done,
         c.payout_method, c.payout_provider_name, c.payout_account_name, c.payout_account_number
    from public.deliveries d
    join public.couriers c on c.user_id = d.courier_id
   where d.id = target_delivery
     and d.status not in ('waiting_payment', 'open', 'cancelled')
     and (d.buyer_id = (select auth.uid()) or private.owns_store(d.store_id) or (select private.is_moderator()));
$$;
