-- =====================================================================
-- 0046 — Accounts for the mobile app (and the website)
--
--  1. Seller type on stores: individual or business (public), plus a
--     PRIVATE table for business details (legal name, TIN, trade licence).
--  2. Account deletion workflow: a person asks to delete their account,
--     can cancel within 14 days, and staff complete it. Completing it
--     removes personal data but KEEPS order, payment and dispute records
--     (they belong to other people too and may be needed by law).
--
-- Safe to run once in the Supabase SQL Editor. Changes no existing rows
-- except giving every existing store seller_type = 'individual'.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Individual or business sellers
-- ---------------------------------------------------------------------
alter table public.stores
  add column seller_type text not null default 'individual' check (seller_type in ('individual', 'business'));

-- Owners may choose it when opening the store and change it later.
grant insert (seller_type) on public.stores to authenticated;
grant update (seller_type) on public.stores to authenticated;

create table public.store_business_details (
  store_id             uuid primary key references public.stores (id) on delete cascade,
  legal_name           text not null check (char_length(btrim(legal_name)) between 2 and 120),
  tin_number           text check (tin_number ~ '^[0-9]{10}$'),                         -- Ethiopian TIN: 10 digits
  trade_license_number text check (char_length(btrim(trade_license_number)) between 3 and 40),
  business_address     text check (char_length(business_address) <= 200),
  updated_at           timestamptz not null default now()
);
alter table public.store_business_details enable row level security;
revoke all on public.store_business_details from anon, authenticated;
grant select on public.store_business_details to authenticated;
create policy "Owners and moderators see business details" on public.store_business_details
  for select to authenticated using (private.owns_store(store_id) or (select private.is_moderator()));

-- Save the business details (owner only). Switches the store to "business".
create function public.seller_save_business_details(
  target_store uuid, p_legal_name text, p_tin text, p_trade_license text, p_address text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.owns_store(target_store) then raise exception 'NOT_ALLOWED'; end if;
  if private.is_suspended(auth.uid()) then raise exception 'ACCOUNT_SUSPENDED'; end if;
  insert into public.store_business_details (store_id, legal_name, tin_number, trade_license_number, business_address)
  values (target_store, btrim(p_legal_name), nullif(btrim(coalesce(p_tin, '')), ''),
          nullif(btrim(coalesce(p_trade_license, '')), ''), nullif(btrim(coalesce(p_address, '')), ''))
  on conflict (store_id) do update set
    legal_name = excluded.legal_name,
    tin_number = excluded.tin_number,
    trade_license_number = excluded.trade_license_number,
    business_address = excluded.business_address,
    updated_at = now();
  update public.stores set seller_type = 'business', updated_at = now() where id = target_store;
end;
$$;
revoke all on function public.seller_save_business_details(uuid, text, text, text, text) from public, anon;
grant execute on function public.seller_save_business_details(uuid, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Account deletion
-- ---------------------------------------------------------------------
create table public.account_deletion_requests (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  status        text not null default 'pending' check (status in ('pending', 'cancelled', 'completed')),
  reason        text check (char_length(reason) <= 500),
  requested_at  timestamptz not null default now(),
  scheduled_for timestamptz not null default now() + interval '14 days',
  completed_at  timestamptz,
  completed_by  uuid references auth.users (id) on delete set null,
  staff_note    text
);
alter table public.account_deletion_requests enable row level security;
revoke all on public.account_deletion_requests from anon, authenticated;
grant select on public.account_deletion_requests to authenticated;
create policy "People see their own deletion request; admins see all" on public.account_deletion_requests
  for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));

alter table public.admin_audit_log drop constraint admin_audit_log_target_type_check;
alter table public.admin_audit_log add constraint admin_audit_log_target_type_check
  check (target_type in ('user', 'store', 'listing', 'review', 'report', 'voucher', 'dispute', 'verification', 'order',
                         'settings', 'courier', 'delivery', 'promotion', 'referral', 'post', 'video', 'affiliate'));

-- What still has to be finished before an account can be closed.
-- Codes (translated by the apps): open_orders, open_seller_orders, open_disputes,
-- active_delivery, pending_withdrawal, staff_role.
create function private.account_deletion_blockers(target uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_remove(array[
    case when exists (select 1 from public.seller_orders so join public.orders o on o.id = so.order_id
                      where o.buyer_id = target and so.status in ('paid', 'processing', 'shipped', 'delivered'))
         then 'open_orders' end,
    case when exists (select 1 from public.seller_orders so join public.stores s on s.id = so.store_id
                      where s.owner_id = target and so.status in ('paid', 'processing', 'shipped', 'delivered'))
         then 'open_seller_orders' end,
    case when exists (select 1 from public.disputes d left join public.stores s on s.id = d.store_id
                      where (d.buyer_id = target or s.owner_id = target) and d.status in ('open', 'seller_declined', 'escalated'))
         then 'open_disputes' end,
    case when exists (select 1 from public.deliveries d
                      where d.courier_id = target and d.status in ('accepted', 'picked_up', 'arrived', 'delivered'))
         then 'active_delivery' end,
    case when exists (select 1 from public.referral_withdrawals w where w.user_id = target and w.status = 'requested')
         then 'pending_withdrawal' end,
    case when exists (select 1 from public.user_roles r where r.user_id = target)
         then 'staff_role' end
  ], null);
$$;
revoke all on function private.account_deletion_blockers(uuid) from public, anon, authenticated;

-- The signed-in person's own state: their request (if any) and what blocks it.
create function public.my_account_deletion()
returns table (status text, requested_at timestamptz, scheduled_for timestamptz, blockers text[])
language sql
stable
security definer
set search_path = ''
as $$
  select r.status, r.requested_at, r.scheduled_for, private.account_deletion_blockers(auth.uid())
  from (select 1) one
  left join public.account_deletion_requests r on r.user_id = auth.uid()
  where auth.uid() is not null;
$$;
revoke all on function public.my_account_deletion() from public, anon;
grant execute on function public.my_account_deletion() to authenticated;

-- Ask to delete my account. Always accepted (stores require this); blockers are
-- returned so the app can explain what staff will finish first.
create function public.request_account_deletion(p_reason text)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  insert into public.account_deletion_requests (user_id, reason)
  values (me, nullif(left(btrim(coalesce(p_reason, '')), 500), ''))
  on conflict (user_id) do update set
    status = 'pending', reason = excluded.reason, requested_at = now(),
    scheduled_for = now() + interval '14 days', completed_at = null, completed_by = null, staff_note = null
  where public.account_deletion_requests.status <> 'completed';
  perform private.notify(me, 'account_deletion', '🗑️ Account deletion requested',
    'Your account will be deleted after 14 days. You can cancel until then in Account → Delete account.', '/account/delete');
  return private.account_deletion_blockers(me);
end;
$$;
revoke all on function public.request_account_deletion(text) from public, anon;
grant execute on function public.request_account_deletion(text) to authenticated;

create function public.cancel_account_deletion()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  update public.account_deletion_requests set status = 'cancelled'
  where user_id = auth.uid() and status = 'pending';
end;
$$;
revoke all on function public.cancel_account_deletion() from public, anon;
grant execute on function public.cancel_account_deletion() to authenticated;

-- Staff list (admins).
create function public.admin_account_deletions(only_due boolean default false)
returns table (user_id uuid, display_name text, email text, status text, reason text,
               requested_at timestamptz, scheduled_for timestamptz, blockers text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  return query
    select r.user_id, p.display_name, u.email::text, r.status, r.reason, r.requested_at, r.scheduled_for,
           private.account_deletion_blockers(r.user_id)
    from public.account_deletion_requests r
    left join public.profiles p on p.id = r.user_id
    left join auth.users u on u.id = r.user_id
    where r.status = 'pending' and (not only_due or r.scheduled_for <= now())
    order by r.scheduled_for;
end;
$$;
revoke all on function public.admin_account_deletions(boolean) from public, anon;
grant execute on function public.admin_account_deletions(boolean) to authenticated;

-- Complete a deletion (admin). Removes personal data and private content,
-- closes the store and its listings, keeps order / payment / dispute records
-- (with the name replaced). The sign-in itself is then removed or banned in
-- Supabase → Authentication → Users (see docs), because the auth schema is
-- managed by Supabase.
create function public.admin_complete_account_deletion(target_user uuid, note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := private.require_reason(note);
  req public.account_deletion_requests%rowtype;
  left_over text[];
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  select * into req from public.account_deletion_requests where user_id = target_user for update;
  if not found or req.status <> 'pending' then raise exception 'NO_PENDING_REQUEST'; end if;
  if req.scheduled_for > now() then raise exception 'GRACE_PERIOD_NOT_OVER'; end if;
  left_over := private.account_deletion_blockers(target_user);
  if cardinality(left_over) > 0 then raise exception 'BLOCKED: %', array_to_string(left_over, ','); end if;

  -- Personal profile data
  update public.profiles
     set display_name = 'Deleted user', phone = null, adult_confirmed_at = null,
         suspended_at = coalesce(suspended_at, now()), suspended_reason = 'Account deleted at the owner''s request'
   where id = target_user;
  update public.public_profiles set display_name = 'Deleted user', bio = null, avatar_path = null, cover_path = null
   where user_id = target_user;
  -- Names copied onto other people's records
  update public.orders set contact_name = 'Deleted user', contact_phone = '', ship_address = null, buyer_note = null where buyer_id = target_user;
  update public.seller_orders so set contact_name = 'Deleted user', contact_phone = '', ship_address = null, buyer_note = null
    from public.orders o where o.id = so.order_id and o.buyer_id = target_user;
  update public.conversations set buyer_name = 'Deleted user' where buyer_id = target_user;
  update public.reviews set reviewer_name = 'Deleted user' where buyer_id = target_user;

  -- Selling: close the store and take everything off sale
  update public.listings set status = 'removed', updated_at = now()
   where store_id in (select id from public.stores where owner_id = target_user) and status <> 'removed';
  update public.stores set status = 'suspended', updated_at = now() where owner_id = target_user;
  delete from public.seller_payment_accounts where store_id in (select id from public.stores where owner_id = target_user);
  delete from public.store_business_details where store_id in (select id from public.stores where owner_id = target_user);
  delete from public.store_pickup_locations where store_id in (select id from public.stores where owner_id = target_user);

  -- Personal lists and activity
  delete from public.cart_items where user_id = target_user;
  delete from public.wishlist_items where user_id = target_user;
  delete from public.store_follows where user_id = target_user;
  delete from public.notifications where user_id = target_user;
  delete from public.video_comments where user_id = target_user;
  delete from public.couriers where user_id = target_user and not exists (
    select 1 from public.deliveries d where d.courier_id = target_user);
  -- Courier rows that delivery history points to stay, with personal data replaced.
  -- '+10000000000' passes the phone check and is not a real number (area code 000).
  update public.couriers
     set full_name = 'Deleted user', phone = '+10000000000', id_number = null, id_card_path = null,
         id_last4 = null, payout_account_name = 'Deleted user', payout_provider_name = null,
         payout_account_number = '0000', status = 'suspended', review_note = 'Account deleted'
   where user_id = target_user;

  update public.account_deletion_requests
     set status = 'completed', completed_at = now(), completed_by = auth.uid(), staff_note = why
   where user_id = target_user;

  perform private.log_admin_action('user.delete', 'user', target_user, 'Deleted user', why,
    jsonb_build_object('requested_at', req.requested_at));
end;
$$;
revoke all on function public.admin_complete_account_deletion(uuid, text) from public, anon;
grant execute on function public.admin_complete_account_deletion(uuid, text) to authenticated;
