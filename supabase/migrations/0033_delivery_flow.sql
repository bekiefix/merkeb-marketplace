-- =====================================================================
-- MARZENEB — Migration 0033: courier delivery flow, step by step
-- Run once in Supabase → SQL Editor, after 0032.
--
--  1. Couriers see a job only when the seller clicks "Start preparing"
--     (not as soon as the buyer pays). Approved couriers in the store's
--     city get a notification; the job list is sorted nearest first.
--  2. Courier accepts → goes to the store → "I received the items";
--     seller → "Shipped with this courier". Both → on the way (as before).
--  3. Buyer → "I received the order", chooses how to pay the delivery
--     fee (cash, transfer to the courier's account, or online through
--     Marzeneb) and can add a tip. Online fees and tips are collected by
--     Marzeneb and paid out to the courier by an admin.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. New columns
-- ---------------------------------------------------------------------
alter table public.deliveries
  add column fee_method         text check (fee_method in ('cash', 'transfer', 'online')),
  add column tip_minor          bigint not null default 0 check (tip_minor between 0 and 1000000),
  add column fee_paid_online_at timestamptz,
  add column payout_status      text not null default 'none' check (payout_status in ('none', 'owed', 'paid')),
  add column payout_at          timestamptz,
  add column payout_reference   text check (char_length(payout_reference) <= 120);
create index deliveries_payout_idx on public.deliveries (courier_id) where payout_status = 'owed';

alter table public.gateway_checkouts add column delivery_id uuid references public.deliveries (id) on delete cascade;
alter table public.gateway_checkouts drop constraint gateway_checkouts_kind_check;
alter table public.gateway_checkouts add constraint gateway_checkouts_kind_check check (kind in ('order', 'promotion', 'delivery'));
alter table public.gateway_checkouts drop constraint gateway_checkouts_check;
alter table public.gateway_checkouts add constraint gateway_checkouts_check check (
  (kind = 'order' and order_id is not null and payment_id is not null)
  or (kind = 'promotion' and promotion_id is not null)
  or (kind = 'delivery' and delivery_id is not null));

-- ---------------------------------------------------------------------
-- 2. The job opens when the seller starts preparing
-- ---------------------------------------------------------------------
create or replace function private.sync_delivery_with_order()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  d      record;
  c      record;
  st     record;
begin
  if new.status is not distinct from old.status then return null; end if;
  if new.status = 'processing' then
    for d in update public.deliveries set status = 'open', opened_at = now()
              where seller_order_id = new.id and status = 'waiting_payment'
              returning id, store_id, fee_minor, distance_km
    loop
      select name, city into st from public.stores where id = d.store_id;
      -- Tell approved couriers in the same city (at most 50)
      for c in select user_id from public.couriers
                where status = 'approved' and st.city is not null and lower(trim(city)) = lower(trim(st.city))
                  and user_id <> (select owner_id from public.stores where id = d.store_id)
                limit 50
      loop
        perform private.notify(c.user_id, 'delivery_new_job', '🛵 New delivery job near you',
          st.name || ' · ' || d.distance_km || ' km · fee ' || to_char(d.fee_minor / 100.0, 'FM999,999,990.00') || ' ETB', '/courier');
      end loop;
    end loop;
  elsif new.status = 'cancelled' then
    update public.deliveries set status = 'cancelled', cancelled_at = now(), last_lat = null, last_lng = null
     where seller_order_id = new.id and status not in ('delivered', 'completed', 'cancelled');
  elsif new.status = 'completed' then
    update public.deliveries
       set status = case when fee_received_at is not null then 'completed' else 'delivered' end,
           delivered_at = now(),
           completed_at = case when fee_received_at is not null then now() end,
           last_lat = null, last_lng = null
     where seller_order_id = new.id and status in ('picked_up', 'arrived');
  end if;
  return null;
end;
$$;

-- Paid orders whose seller hasn't started yet go back to "waiting" (none are lost:
-- they open again the moment the seller clicks "Start preparing").
update public.deliveries d set status = 'waiting_payment', opened_at = null
  from public.seller_orders so
 where so.id = d.seller_order_id and d.status = 'open' and so.status = 'paid';

-- ---------------------------------------------------------------------
-- 3. Buyer: "I received the order" + how the fee (and tip) is paid
-- ---------------------------------------------------------------------
drop function public.buyer_confirm_delivery(uuid);
create function public.buyer_confirm_delivery(target_delivery uuid, pay_method text default 'cash', tip bigint default 0)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  d   public.deliveries%rowtype;
  total text;
begin
  d := private.lock_delivery(target_delivery);
  if d.buyer_id is distinct from auth.uid() then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if d.status not in ('picked_up', 'arrived') then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  if pay_method not in ('cash', 'transfer', 'online') then raise exception 'INVALID_METHOD' using errcode = 'check_violation'; end if;
  if pay_method = 'online' and not private.any_gateway_enabled() then raise exception 'ONLINE_OFF' using errcode = 'check_violation'; end if;
  if coalesce(tip, 0) not between 0 and 1000000 then raise exception 'INVALID_TIP' using errcode = 'check_violation'; end if;

  update public.deliveries set fee_method = pay_method, tip_minor = coalesce(tip, 0) where id = d.id;
  perform set_config('marzeneb.actor', 'buyer', true);
  perform set_config('marzeneb.note', 'Received from the courier', true);
  update public.seller_orders
     set status = 'completed', completed_at = now(), delivered_at = coalesce(delivered_at, now())
   where id = d.seller_order_id;

  total := to_char((d.fee_minor + coalesce(tip, 0)) / 100.0, 'FM999,999,990.00');
  if d.courier_id is not null then
    perform private.notify(d.courier_id, 'delivery_confirmed', '✅ The buyer received the order',
      case pay_method
        when 'online' then 'The buyer is paying ' || total || ' ETB online (fee' || case when tip > 0 then ' + tip' else '' end || '). Marzeneb pays it to your account.'
        when 'transfer' then 'The buyer is sending ' || total || ' ETB to your account. Tap "Fee received" when it arrives.'
        else 'Collect ' || total || ' ETB in cash' || case when tip > 0 then ' (includes a tip 🎉)' else '' end || ', then tap "Fee received".'
      end, '/courier/jobs/' || d.id);
  end if;
  return (select status from public.deliveries where id = d.id);
end;
$$;
revoke all on function public.buyer_confirm_delivery(uuid, text, bigint) from public, anon;
grant execute on function public.buyer_confirm_delivery(uuid, text, bigint) to authenticated;

-- Buyer can switch how they pay before the fee is received (e.g. online didn't work → cash)
create function public.buyer_change_fee_method(target_delivery uuid, pay_method text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare d public.deliveries%rowtype;
begin
  d := private.lock_delivery(target_delivery);
  if d.buyer_id is distinct from auth.uid() then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if d.status <> 'delivered' or d.fee_received_at is not null then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  if pay_method not in ('cash', 'transfer', 'online') then raise exception 'INVALID_METHOD' using errcode = 'check_violation'; end if;
  if pay_method = 'online' and not private.any_gateway_enabled() then raise exception 'ONLINE_OFF' using errcode = 'check_violation'; end if;
  update public.deliveries set fee_method = pay_method where id = d.id;
  if d.courier_id is not null then
    perform private.notify(d.courier_id, 'delivery_confirmed', 'Delivery fee: payment method changed',
      'The buyer will now pay by ' || pay_method || '.', '/courier/jobs/' || d.id);
  end if;
  return pay_method;
end;
$$;
revoke all on function public.buyer_change_fee_method(uuid, text) from public, anon;
grant execute on function public.buyer_change_fee_method(uuid, text) to authenticated;

-- Courier: "fee received" — for cash or transfer (online is confirmed by the gateway)
create or replace function public.courier_confirm_fee(target_delivery uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare d public.deliveries%rowtype;
begin
  d := private.lock_delivery(target_delivery);
  if d.courier_id is distinct from auth.uid() then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if d.status not in ('arrived', 'delivered') or d.fee_received_at is not null then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  update public.deliveries
     set fee_received_at = now(),
         fee_method = case when fee_method = 'online' then 'cash' else coalesce(fee_method, 'cash') end, -- paid by hand after all
         status = case when status = 'delivered' then 'completed' else status end,
         completed_at = case when status = 'delivered' then now() else completed_at end
   where id = d.id;
  return (select status from public.deliveries where id = d.id);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Paying the delivery fee + tip online (Chapa, Stripe, PayPal)
-- ---------------------------------------------------------------------
create or replace function public.start_gateway_checkout(checkout_kind text, target uuid, gateway text)
returns table (checkout_id uuid, amount_minor bigint, currency text, etb_amount_minor bigint, mode text, title text, cancel_path text, done_path text)
language plpgsql security definer set search_path = ''
as $$
declare
  me    uuid := auth.uid();
  g     public.payment_gateways%rowtype;
  ord   record;
  pay   record;
  pr    record;
  dl    record;
  etb   bigint;
  v_order uuid;
  v_payment uuid;
  v_promo uuid;
  v_delivery uuid;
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
  elsif checkout_kind = 'delivery' then
    select d.*, so.order_number into dl
      from public.deliveries d join public.seller_orders so on so.id = d.seller_order_id
     where d.id = target and d.buyer_id = me for update of d;
    if not found or dl.status <> 'delivered' or dl.fee_received_at is not null or dl.fee_method <> 'online' or dl.courier_id is null then
      raise exception 'FEE_NOT_PAYABLE' using errcode = 'check_violation';
    end if;
    etb := dl.fee_minor + dl.tip_minor;
    if etb <= 0 then raise exception 'FEE_NOT_PAYABLE' using errcode = 'check_violation'; end if;
    v_delivery := dl.id;
    v_title := 'Delivery fee' || case when dl.tip_minor > 0 then ' + tip' else '' end || ' · ' || dl.order_number;
    v_cancel := '/orders/' || dl.order_id; v_done := '/orders/' || dl.order_id || '?fee=paid';
  else
    raise exception 'UNKNOWN_KIND' using errcode = 'check_violation';
  end if;

  if gateway = 'paypal' then
    cur := 'USD';
    amt := greatest(1, round(etb::numeric / g.etb_per_usd));
  else
    cur := 'ETB';
    amt := etb;
  end if;

  insert into public.gateway_checkouts (kind, order_id, payment_id, promotion_id, delivery_id, user_id, gateway, mode, amount_minor, currency, etb_amount_minor)
  values (checkout_kind, v_order, v_payment, v_promo, v_delivery, me, gateway, g.mode, amt, cur, etb)
  returning id into new_id;

  return query select new_id, amt, cur, etb, g.mode, v_title, v_cancel, v_done;
end;
$$;

create or replace function public.settle_gateway_checkout(server_secret text, target_checkout uuid, gateway text, session_ref text,
                                                          paid_amount_minor bigint, paid_currency text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  c    public.gateway_checkouts%rowtype;
  ord  record;
  pr   record;
  dl   record;
  late boolean := false;
begin
  perform private.check_server_secret(server_secret);
  select * into c from public.gateway_checkouts where id = target_checkout for update;
  if not found or c.gateway <> settle_gateway_checkout.gateway then raise exception 'CHECKOUT_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if c.status <> 'started' then return c.status; end if;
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
  elsif c.kind = 'promotion' then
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
  else
    select * into dl from public.deliveries where id = c.delivery_id for update;
    if dl.fee_received_at is not null or dl.status <> 'delivered' or dl.fee_minor + dl.tip_minor <> c.etb_amount_minor then
      late := true;   -- already paid by hand, or the amount changed
    else
      update public.deliveries
         set fee_received_at = now(), fee_paid_online_at = now(), fee_method = 'online',
             status = 'completed', completed_at = now(), payout_status = 'owed'
       where id = dl.id;
      if dl.courier_id is not null then
        perform private.notify(dl.courier_id, 'delivery_paid_online', '💳 Delivery fee paid online',
          to_char(c.etb_amount_minor / 100.0, 'FM999,999,990.00') || ' ETB' || case when dl.tip_minor > 0 then ' (with tip)' else '' end
            || ' was paid online. Marzeneb will send it to your account.', '/courier');
      end if;
    end if;
  end if;

  update public.gateway_checkouts
     set status = case when late then 'paid_late' else 'paid' end, gateway_session = left(session_ref, 200), paid_at = now()
   where id = c.id;
  if late then
    perform private.notify(c.user_id, 'payment_late', '⚠️ Your payment arrived late',
      'We received your payment after it was no longer needed. Marzeneb will refund it.', '/account');
  end if;
  return case when late then 'paid_late' else 'paid' end;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Paying couriers what Marzeneb collected online (admin)
-- ---------------------------------------------------------------------
create function public.admin_courier_payouts()
returns table (courier_id uuid, full_name text, phone text, payout_method text, payout_provider_name text,
               payout_account_name text, payout_account_number text, deliveries bigint, fees_minor bigint, tips_minor bigint, oldest timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return query
  select c.user_id, c.full_name, c.phone, c.payout_method, c.payout_provider_name, c.payout_account_name, c.payout_account_number,
         count(*), sum(d.fee_minor)::bigint, sum(d.tip_minor)::bigint, min(d.fee_paid_online_at)
    from public.deliveries d join public.couriers c on c.user_id = d.courier_id
   where d.payout_status = 'owed'
   group by c.user_id, c.full_name, c.phone, c.payout_method, c.payout_provider_name, c.payout_account_name, c.payout_account_number
   order by min(d.fee_paid_online_at);
end;
$$;

create function public.admin_mark_courier_paid(target_courier uuid, reference text, reason text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  why   text;
  ref   text := nullif(trim(coalesce(reference, '')), '');
  total bigint;
  n     integer;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if ref is null or char_length(ref) > 120 then raise exception 'REFERENCE_REQUIRED' using errcode = 'check_violation'; end if;
  with paid as (
    update public.deliveries set payout_status = 'paid', payout_at = now(), payout_reference = ref
     where courier_id = target_courier and payout_status = 'owed'
    returning fee_minor + tip_minor as amount
  )
  select coalesce(sum(amount), 0), count(*) into total, n from paid;
  if n = 0 then raise exception 'NOTHING_OWED' using errcode = 'no_data_found'; end if;
  perform private.log_admin_action('courier.payout', 'courier', target_courier, n || ' deliveries', why,
    jsonb_build_object('amount_minor', total, 'reference', ref));
  perform private.notify(target_courier, 'courier_paid', '💸 Marzeneb paid you',
    to_char(total / 100.0, 'FM999,999,990.00') || ' ETB for ' || n || ' online-paid deliver' || case when n = 1 then 'y' else 'ies' end || '. Reference: ' || ref, '/courier');
  return total;
end;
$$;

revoke all on function public.admin_courier_payouts() from public, anon;
grant execute on function public.admin_courier_payouts() to authenticated;
revoke all on function public.admin_mark_courier_paid(uuid, text, text) from public, anon;
grant execute on function public.admin_mark_courier_paid(uuid, text, text) to authenticated;
