-- =====================================================================
-- MERKEB — Migration 0020: disputes and (mock) refunds
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0019.
--
-- Flow:
--   1. Buyer opens a dispute on one store's part of an order
--      (within 30 days of payment; one open dispute at a time).
--   2. Seller answers within 3 days: refund (full or partial) or decline.
--   3. Buyer can accept/close, or ESCALATE to Merkeb (after a decline,
--      or if the seller doesn't answer within 3 days).
--   4. An admin decides: refund amount (0 = no refund) + reason.
-- Refunds:
--   • MOCK only (no real money). Recorded in public.refunds.
--   • Never more than the seller's part, nor more than the buyer paid.
--   • Full refund → that store's order is cancelled; unshipped items
--     go back into stock; digital downloads stop working.
--   • If a referral's first order is fully refunded, unused rewards
--     from that referral are cancelled.
-- =====================================================================

alter table public.orders        add column refunded_minor bigint not null default 0 check (refunded_minor >= 0);
alter table public.seller_orders add column refunded_minor bigint not null default 0 check (refunded_minor >= 0);

-- order timeline: allow "staff" refunds to be logged as admin (already allowed)

create table public.disputes (
  id                      uuid primary key default gen_random_uuid(),
  seller_order_id         uuid not null references public.seller_orders (id) on delete cascade,
  order_id                uuid not null references public.orders (id) on delete cascade,
  buyer_id                uuid not null references auth.users (id) on delete cascade,
  store_id                uuid not null references public.stores (id) on delete cascade,
  order_number            text not null,
  store_name              text not null,
  reason                  text not null check (reason in ('not_received', 'not_as_described', 'damaged', 'wrong_item', 'digital_not_working', 'other')),
  description             text not null check (char_length(description) between 10 and 2000),
  requested_refund_minor  bigint not null check (requested_refund_minor > 0),
  status                  text not null default 'open'
                          check (status in ('open', 'seller_declined', 'escalated', 'resolved', 'closed')),
  resolution              text check (resolution in ('refund_full', 'refund_partial', 'no_refund', 'withdrawn')),
  resolved_by             text check (resolved_by in ('buyer', 'seller', 'staff')),
  refund_minor            bigint not null default 0 check (refund_minor >= 0),
  resolution_note         text,
  seller_deadline         timestamptz not null default now() + interval '3 days',
  escalated_at            timestamptz,
  resolved_at             timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create unique index disputes_one_active on public.disputes (seller_order_id)
  where status in ('open', 'seller_declined', 'escalated');
create index disputes_buyer_idx on public.disputes (buyer_id, created_at desc);
create index disputes_store_idx on public.disputes (store_id, created_at desc);
create index disputes_queue_idx on public.disputes (status, created_at);

create table public.dispute_messages (
  id           bigint generated always as identity primary key,
  dispute_id   uuid not null references public.disputes (id) on delete cascade,
  author_id    uuid references auth.users (id) on delete set null,
  author_role  text not null check (author_role in ('buyer', 'seller', 'staff', 'system')),
  body         text not null check (char_length(body) between 1 and 2000),
  created_at   timestamptz not null default now()
);
create index dispute_messages_idx on public.dispute_messages (dispute_id, created_at);

create table public.refunds (
  id                  uuid primary key default gen_random_uuid(),
  dispute_id          uuid references public.disputes (id) on delete set null,
  order_id            uuid not null references public.orders (id) on delete cascade,
  seller_order_id     uuid not null references public.seller_orders (id) on delete cascade,
  payment_id          uuid references public.payments (id) on delete set null,
  amount_minor        bigint not null check (amount_minor > 0),
  currency            char(3) not null default 'ETB',
  provider            text not null default 'mock' check (provider in ('mock')),
  provider_reference  text not null unique,
  status              text not null default 'succeeded' check (status in ('succeeded')),
  issued_by           text not null check (issued_by in ('seller', 'staff')),
  created_at          timestamptz not null default now()
);
create index refunds_order_idx on public.refunds (order_id);

alter table public.disputes enable row level security;
alter table public.dispute_messages enable row level security;
alter table public.refunds enable row level security;

create function private.can_see_dispute(d_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.disputes d
     where d.id = d_id
       and (d.buyer_id = auth.uid() or private.owns_store(d.store_id) or private.is_moderator() or private.has_role('support'::public.staff_role))
  );
$$;
revoke all on function private.can_see_dispute(uuid) from public, anon;
grant execute on function private.can_see_dispute(uuid) to authenticated;

create policy "Buyer, seller and staff see the dispute"
  on public.disputes for select to authenticated
  using (buyer_id = (select auth.uid()) or (select private.owns_store(store_id))
         or (select private.is_moderator()) or (select private.has_role('support'::public.staff_role)));
create policy "Buyer, seller and staff see dispute messages"
  on public.dispute_messages for select to authenticated
  using ((select private.can_see_dispute(dispute_id)));
create policy "Buyer, seller and staff see refunds"
  on public.refunds for select to authenticated
  using (
    exists (select 1 from public.orders o where o.id = order_id and o.buyer_id = (select auth.uid()))
    or exists (select 1 from public.seller_orders so where so.id = seller_order_id and private.owns_store(so.store_id))
    or (select private.is_moderator())
  );
grant select on public.disputes, public.dispute_messages, public.refunds to authenticated;
-- No direct writes: everything below.

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
-- How much can still be refunded for this store's part of the order
create function private.refundable_minor(so_id uuid)
returns bigint language sql stable security definer set search_path = ''
as $$
  select greatest(0, least(
           so.subtotal_minor - so.discount_minor - so.refunded_minor,
           o.total_minor - o.refunded_minor))
    from public.seller_orders so join public.orders o on o.id = so.order_id
   where so.id = so_id;
$$;

create function private.dispute_say(d_id uuid, role text, msg text)
returns void language sql security definer set search_path = ''
as $$
  insert into public.dispute_messages (dispute_id, author_id, author_role, body)
  values (d_id, case when role = 'system' then null else auth.uid() end, role, left(msg, 2000));
  update public.disputes set updated_at = now() where id = d_id;
$$;

-- The one place where refunds happen (MOCK)
create function private.issue_refund(d public.disputes, amount bigint, by_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  so      public.seller_orders%rowtype;
  o       public.orders%rowtype;
  pay_id  uuid;
  full_so boolean;
begin
  if amount <= 0 then return; end if;
  select * into so from public.seller_orders where id = d.seller_order_id for update;
  select * into o from public.orders where id = so.order_id for update;
  if amount > private.refundable_minor(so.id) then raise exception 'REFUND_TOO_LARGE:%', private.refundable_minor(so.id); end if;

  select p.id into pay_id from public.payments p where p.order_id = o.id and p.status = 'succeeded' order by p.created_at desc limit 1;

  insert into public.refunds (dispute_id, order_id, seller_order_id, payment_id, amount_minor, provider_reference, issued_by)
  values (d.id, o.id, so.id, pay_id, amount, 'mock_refund_' || replace(gen_random_uuid()::text, '-', ''), by_role);

  update public.seller_orders set refunded_minor = refunded_minor + amount where id = so.id;
  update public.orders set refunded_minor = refunded_minor + amount where id = o.id;
  if o.refunded_minor + amount >= o.total_minor and pay_id is not null then
    update public.payments set status = 'refunded', updated_at = now() where id = pay_id;
  end if;

  full_so := so.refunded_minor + amount >= so.subtotal_minor - so.discount_minor;
  if full_so and so.status <> 'cancelled' then
    -- items not shipped yet go back into stock
    if so.status in ('paid', 'processing') then
      update public.listings l
         set stock_quantity = l.stock_quantity + i.qty
        from (select oi.listing_id, sum(oi.quantity)::int as qty
                from public.order_items oi
               where oi.seller_order_id = so.id and oi.department = 'physical' and oi.listing_id is not null
               group by oi.listing_id) i
       where l.id = i.listing_id and l.stock_quantity is not null;
    end if;
    perform set_config('merkeb.actor', case when by_role = 'staff' then 'admin' else 'seller' end, true);
    perform set_config('merkeb.note', 'Refunded in full', true);
    update public.seller_orders set status = 'cancelled' where id = so.id;
  end if;

  -- Fully refunded first order of a referral → cancel its unused rewards
  if o.refunded_minor + amount >= o.total_minor then
    update public.vouchers v
       set status = 'cancelled', cancelled_reason = 'The qualifying order was refunded'
      from public.referrals r
     where r.first_order_id = o.id and v.referral_id = r.id and v.status = 'available';
  end if;

  perform private.notify(d.buyer_id, 'refund_issued', '💸 Refund issued',
    'You were refunded ' || to_char(amount / 100.0, 'FM999,999,990.00') || ' ETB for order ' || so.order_number || ' (test refund).',
    '/orders/' || o.id);
end;
$$;

-- ---------------------------------------------------------------------
-- Buyer: open a dispute
-- ---------------------------------------------------------------------
create function public.open_dispute(target_seller_order uuid, dispute_reason text, details text, requested_refund bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  so    public.seller_orders%rowtype;
  o     public.orders%rowtype;
  owner uuid;
  max_r bigint;
  d_id  uuid;
  txt   text := btrim(coalesce(details, ''));
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  select * into so from public.seller_orders where id = target_seller_order;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  select * into o from public.orders where id = so.order_id;
  if o.buyer_id <> auth.uid() then raise exception 'ORDER_NOT_FOUND'; end if;
  if so.status not in ('paid', 'processing', 'shipped', 'delivered', 'completed') then raise exception 'NOT_DISPUTABLE'; end if;
  if o.created_at < now() - interval '30 days' then raise exception 'TOO_LATE'; end if;
  if dispute_reason not in ('not_received', 'not_as_described', 'damaged', 'wrong_item', 'digital_not_working', 'other') then raise exception 'INVALID_REASON'; end if;
  if char_length(txt) not between 10 and 2000 then raise exception 'INVALID_DESCRIPTION'; end if;
  if exists (select 1 from public.disputes where seller_order_id = so.id and status in ('open', 'seller_declined', 'escalated')) then
    raise exception 'DISPUTE_EXISTS';
  end if;
  if (select count(*) from public.disputes where seller_order_id = so.id) >= 3 then raise exception 'TOO_MANY_DISPUTES'; end if;
  max_r := private.refundable_minor(so.id);
  if max_r <= 0 then raise exception 'NOTHING_TO_REFUND'; end if;
  if requested_refund is null or requested_refund < 1 or requested_refund > max_r then raise exception 'INVALID_AMOUNT:%', max_r; end if;

  insert into public.disputes (seller_order_id, order_id, buyer_id, store_id, order_number, store_name, reason, description, requested_refund_minor)
  values (so.id, o.id, o.buyer_id, so.store_id, so.order_number, (select s.name from public.stores s where s.id = so.store_id),
          dispute_reason, txt, requested_refund)
  returning id into d_id;
  perform private.dispute_say(d_id, 'buyer', txt);

  select s.owner_id into owner from public.stores s where s.id = so.store_id;
  perform private.notify(owner, 'dispute_opened', '⚖️ A buyer opened a dispute',
    'Order ' || so.order_number || '. Please answer within 3 days.', '/disputes/' || d_id);
  return d_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Anyone involved: add a message
-- ---------------------------------------------------------------------
create function public.dispute_add_message(target_dispute uuid, message_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d     public.disputes%rowtype;
  role  text;
  owner uuid;
  txt   text := btrim(coalesce(message_text, ''));
begin
  select * into d from public.disputes where id = target_dispute;
  if not found then raise exception 'DISPUTE_NOT_FOUND'; end if;
  select s.owner_id into owner from public.stores s where s.id = d.store_id;
  role := case when d.buyer_id = auth.uid() then 'buyer'
               when owner = auth.uid() then 'seller'
               when private.is_admin() or private.has_role('support'::public.staff_role) then 'staff'
          end;
  if role is null then raise exception 'DISPUTE_NOT_FOUND'; end if;
  if d.status in ('resolved', 'closed') then raise exception 'DISPUTE_CLOSED'; end if;
  if char_length(txt) not between 1 and 2000 then raise exception 'INVALID_MESSAGE'; end if;
  if (select count(*) from public.dispute_messages where author_id = auth.uid() and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'TOO_MANY_MESSAGES';
  end if;
  perform private.dispute_say(d.id, role, txt);
  if role <> 'buyer' then
    perform private.notify(d.buyer_id, 'dispute_message', '⚖️ New message in your dispute', left(txt, 140), '/disputes/' || d.id);
  end if;
  if role <> 'seller' then
    perform private.notify(owner, 'dispute_message', '⚖️ New message in a dispute', left(txt, 140), '/disputes/' || d.id);
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Seller: refund (full/partial) or decline
-- ---------------------------------------------------------------------
create function public.seller_answer_dispute(target_dispute uuid, refund_amount bigint, message_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d   public.disputes%rowtype;
  txt text := btrim(coalesce(message_text, ''));
  mx  bigint;
begin
  select * into d from public.disputes where id = target_dispute for update;
  if not found or not private.owns_store(d.store_id) then raise exception 'DISPUTE_NOT_FOUND'; end if;
  if d.status <> 'open' then raise exception 'NOT_WAITING_FOR_SELLER'; end if;
  if char_length(txt) not between 5 and 2000 then raise exception 'INVALID_MESSAGE'; end if;
  mx := private.refundable_minor(d.seller_order_id);

  if coalesce(refund_amount, 0) <= 0 then
    update public.disputes set status = 'seller_declined', updated_at = now() where id = d.id;
    perform private.dispute_say(d.id, 'seller', txt);
    perform private.notify(d.buyer_id, 'dispute_declined', '⚖️ The seller declined your refund request',
      'You can accept, or ask Merkeb to decide.', '/disputes/' || d.id);
  else
    if refund_amount > mx then raise exception 'REFUND_TOO_LARGE:%', mx; end if;
    perform private.dispute_say(d.id, 'seller', txt);
    perform private.issue_refund(d, refund_amount, 'seller');
    update public.disputes
       set status = 'resolved', resolved_by = 'seller', resolved_at = now(), refund_minor = refund_amount,
           resolution = case when refund_amount >= mx then 'refund_full' else 'refund_partial' end,
           resolution_note = txt, updated_at = now()
     where id = d.id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Buyer: close (accept) or escalate to Merkeb
-- ---------------------------------------------------------------------
create function public.buyer_close_dispute(target_dispute uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.disputes%rowtype;
  owner uuid;
begin
  select * into d from public.disputes where id = target_dispute for update;
  if not found or d.buyer_id <> auth.uid() then raise exception 'DISPUTE_NOT_FOUND'; end if;
  if d.status not in ('open', 'seller_declined', 'escalated') then raise exception 'DISPUTE_CLOSED'; end if;
  update public.disputes
     set status = 'closed', resolved_by = 'buyer', resolved_at = now(),
         resolution = case when d.status = 'seller_declined' then 'no_refund' else 'withdrawn' end, updated_at = now()
   where id = d.id;
  perform private.dispute_say(d.id, 'system', 'The buyer closed the dispute.');
  select s.owner_id into owner from public.stores s where s.id = d.store_id;
  perform private.notify(owner, 'dispute_closed', '⚖️ Dispute closed by the buyer', 'No further action needed.', '/disputes/' || d.id);
end;
$$;

create function public.buyer_escalate_dispute(target_dispute uuid, message_text text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.disputes%rowtype;
  owner uuid;
begin
  select * into d from public.disputes where id = target_dispute for update;
  if not found or d.buyer_id <> auth.uid() then raise exception 'DISPUTE_NOT_FOUND'; end if;
  if not (d.status = 'seller_declined' or (d.status = 'open' and now() >= d.seller_deadline)) then
    raise exception 'CANNOT_ESCALATE_YET';
  end if;
  update public.disputes set status = 'escalated', escalated_at = now(), updated_at = now() where id = d.id;
  perform private.dispute_say(d.id, 'system', 'The buyer asked Merkeb to decide.');
  if char_length(btrim(coalesce(message_text, ''))) > 0 then
    perform private.dispute_say(d.id, 'buyer', btrim(message_text));
  end if;
  select s.owner_id into owner from public.stores s where s.id = d.store_id;
  perform private.notify(owner, 'dispute_escalated', '⚖️ Merkeb will review a dispute',
    'You can still add information for our team.', '/disputes/' || d.id);
end;
$$;

-- ---------------------------------------------------------------------
-- Staff (admins): decide an escalated dispute
-- ---------------------------------------------------------------------
create function public.admin_resolve_dispute(target_dispute uuid, refund_amount bigint, reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  why   text := private.require_reason(reason);
  d     public.disputes%rowtype;
  owner uuid;
  mx    bigint;
  amt   bigint := greatest(0, coalesce(refund_amount, 0));
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  select * into d from public.disputes where id = target_dispute for update;
  if not found then raise exception 'DISPUTE_NOT_FOUND'; end if;
  if d.status not in ('open', 'seller_declined', 'escalated') then raise exception 'DISPUTE_CLOSED'; end if;
  mx := private.refundable_minor(d.seller_order_id);
  if amt > mx then raise exception 'REFUND_TOO_LARGE:%', mx; end if;

  perform private.dispute_say(d.id, 'staff', 'Merkeb decision: ' || why);
  perform private.issue_refund(d, amt, 'staff');
  update public.disputes
     set status = 'resolved', resolved_by = 'staff', resolved_at = now(), refund_minor = amt,
         resolution = case when amt = 0 then 'no_refund' when amt >= mx then 'refund_full' else 'refund_partial' end,
         resolution_note = why, updated_at = now()
   where id = d.id;

  select s.owner_id into owner from public.stores s where s.id = d.store_id;
  perform private.notify(owner, 'dispute_resolved', '⚖️ Merkeb decided a dispute', why, '/disputes/' || d.id);
  if amt = 0 then
    perform private.notify(d.buyer_id, 'dispute_resolved', '⚖️ Merkeb decided your dispute', why, '/disputes/' || d.id);
  end if;
  perform private.log_admin_action('dispute.resolve', 'dispute', d.id, null, why,
    jsonb_build_object('refund_minor', amt, 'seller_order_id', d.seller_order_id));
end;
$$;

revoke all on function private.refundable_minor(uuid) from public, anon;
grant execute on function private.refundable_minor(uuid) to authenticated;
revoke all on function private.issue_refund(public.disputes, bigint, text) from public, anon, authenticated;
revoke all on function private.dispute_say(uuid, text, text) from public, anon, authenticated;

-- How much can still be refunded (for forms); only for people involved
create function public.dispute_refundable(target_seller_order uuid)
returns bigint
language plpgsql stable security definer set search_path = ''
as $$
declare
  so public.seller_orders%rowtype;
begin
  select * into so from public.seller_orders where id = target_seller_order;
  if not found then return null; end if;
  if not (exists (select 1 from public.orders o where o.id = so.order_id and o.buyer_id = auth.uid())
          or private.owns_store(so.store_id) or private.is_moderator()) then
    return null;
  end if;
  return private.refundable_minor(so.id);
end;
$$;

revoke all on function public.open_dispute(uuid, text, text, bigint) from public, anon;
revoke all on function public.dispute_add_message(uuid, text) from public, anon;
revoke all on function public.seller_answer_dispute(uuid, bigint, text) from public, anon;
revoke all on function public.buyer_close_dispute(uuid) from public, anon;
revoke all on function public.buyer_escalate_dispute(uuid, text) from public, anon;
revoke all on function public.admin_resolve_dispute(uuid, bigint, text) from public, anon;
revoke all on function public.dispute_refundable(uuid) from public, anon;
grant execute on function public.open_dispute(uuid, text, text, bigint) to authenticated;
grant execute on function public.dispute_add_message(uuid, text) to authenticated;
grant execute on function public.seller_answer_dispute(uuid, bigint, text) to authenticated;
grant execute on function public.buyer_close_dispute(uuid) to authenticated;
grant execute on function public.buyer_escalate_dispute(uuid, text) to authenticated;
grant execute on function public.admin_resolve_dispute(uuid, bigint, text) to authenticated;
grant execute on function public.dispute_refundable(uuid) to authenticated;

-- Dashboard: add dispute numbers
create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  return jsonb_build_object(
    'users_total',          (select count(*) from public.profiles),
    'users_new_7d',         (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    'users_suspended',      (select count(*) from public.profiles where suspended_at is not null),
    'stores_total',         (select count(*) from public.stores),
    'stores_suspended',     (select count(*) from public.stores where status = 'suspended'),
    'listings_active',      (select count(*) from public.listings where status = 'active'),
    'listings_removed',     (select count(*) from public.listings where status = 'removed'),
    'orders_paid_30d',      (select count(*) from public.orders where status = 'paid' and created_at > now() - interval '30 days'),
    'sales_30d_minor',      (select coalesce(sum(total_minor + voucher_discount_minor), 0) from public.orders where status = 'paid' and created_at > now() - interval '30 days'),
    'orders_pending',       (select count(*) from public.orders where status = 'pending_payment'),
    'promotions_running',   (select count(*) from public.promotions where status = 'active' and ends_at > now()),
    'promotion_income_30d_minor', (select coalesce(sum(price_minor), 0) from public.promotions where paid_at > now() - interval '30 days'),
    'tickets_open',         (select count(*) from public.support_tickets where status = 'open'),
    'reports_open',         (select count(*) from public.message_reports where status = 'open'),
    'verifications_pending',(select count(*) from public.stores where verification_status = 'pending'),
    'disputes_escalated',   (select count(*) from public.disputes where status = 'escalated'),
    'disputes_open',        (select count(*) from public.disputes where status in ('open', 'seller_declined')),
    'refunds_30d_minor',    (select coalesce(sum(amount_minor), 0) from public.refunds where created_at > now() - interval '30 days')
  );
end;
$$;
