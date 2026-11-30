-- =====================================================================
-- MERKEB — Migration 0017: admin dashboard, suspensions, moderation,
--                          and the staff audit log
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0016.
--
-- Roles:
--   admin      → everything below
--   moderator  → stores and listings moderation (no user accounts)
--   support    → support queue only (from migration 0013)
-- Every staff action is written to the audit log (who, what, why, when).
-- Nobody can edit or delete audit log entries.
-- =====================================================================

create function private.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select private.has_role('admin'::public.staff_role); $$;

create function private.is_moderator()
returns boolean language sql stable security definer set search_path = ''
as $$ select private.has_role('admin'::public.staff_role) or private.has_role('moderator'::public.staff_role); $$;

revoke all on function private.is_admin() from public, anon;
revoke all on function private.is_moderator() from public, anon;
grant execute on function private.is_admin() to authenticated;
grant execute on function private.is_moderator() to authenticated;

-- ---------------------------------------------------------------------
-- 1. Audit log
-- ---------------------------------------------------------------------
create table public.admin_audit_log (
  id           bigint generated always as identity primary key,
  actor_id     uuid references auth.users (id) on delete set null,
  actor_name   text not null,
  action       text not null,
  target_type  text not null check (target_type in ('user', 'store', 'listing', 'review', 'report', 'voucher', 'dispute', 'verification', 'order')),
  target_id    uuid,
  target_label text,
  reason       text,
  details      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index admin_audit_log_created_idx on public.admin_audit_log (created_at desc);
create index admin_audit_log_target_idx on public.admin_audit_log (target_type, target_id);

alter table public.admin_audit_log enable row level security;
create policy "Admins read the audit log"
  on public.admin_audit_log for select to authenticated
  using ((select private.is_admin()));
grant select on public.admin_audit_log to authenticated;
-- No insert/update/delete grants: only the functions below can write, and nobody can change history.

create function private.log_admin_action(
  act text, t_type text, t_id uuid, t_label text, why text, extra jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.admin_audit_log (actor_id, actor_name, action, target_type, target_id, target_label, reason, details)
  values (
    auth.uid(),
    coalesce((select p.display_name from public.profiles p where p.id = auth.uid()), 'Staff'),
    act, t_type, t_id, left(t_label, 200), left(why, 1000), coalesce(extra, '{}'::jsonb)
  );
$$;
revoke all on function private.log_admin_action(text, text, uuid, text, text, jsonb) from public, anon, authenticated;

-- A reason is required for every moderation action
create function private.require_reason(why text)
returns text language plpgsql immutable set search_path = ''
as $$
begin
  if char_length(btrim(coalesce(why, ''))) not between 5 and 1000 then
    raise exception 'REASON_REQUIRED';
  end if;
  return btrim(why);
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Account suspension
-- ---------------------------------------------------------------------
alter table public.profiles add column suspended_at timestamptz;
alter table public.profiles add column suspended_reason text;
-- (Users can't change these: only display_name, phone, language and mode are updatable.)

create function private.is_suspended(uid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.profiles where id = uid and suspended_at is not null); $$;

-- A suspended account can still sign in, read, and contact support —
-- but can't buy, sell, message, review or promote.
create function private.block_if_suspended()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null and private.is_suspended(auth.uid()) then
    raise exception 'ACCOUNT_SUSPENDED';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger block_suspended before insert on public.orders            for each row execute function private.block_if_suspended();
create trigger block_suspended before insert on public.cart_items        for each row execute function private.block_if_suspended();
create trigger block_suspended before insert on public.messages          for each row execute function private.block_if_suspended();
create trigger block_suspended before insert on public.conversations     for each row execute function private.block_if_suspended();
create trigger block_suspended before insert on public.reviews           for each row execute function private.block_if_suspended();
create trigger block_suspended before insert or update on public.listings for each row execute function private.block_if_suspended();
create trigger block_suspended before insert on public.stores            for each row execute function private.block_if_suspended();
create trigger block_suspended before insert on public.coupons           for each row execute function private.block_if_suspended();
create trigger block_suspended before insert on public.promotions        for each row execute function private.block_if_suspended();
create trigger block_suspended before insert on public.wishlist_items    for each row execute function private.block_if_suspended();

-- ---------------------------------------------------------------------
-- 3. Dashboard numbers
-- ---------------------------------------------------------------------
create function public.admin_dashboard_stats()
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
    'verifications_pending',(select count(*) from public.stores where verification_status = 'pending')
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Users (admins only)
-- ---------------------------------------------------------------------
create function public.admin_search_users(search text default null, max_rows integer default 50)
returns table (
  id uuid, display_name text, email text, phone text, created_at timestamptz,
  suspended_at timestamptz, suspended_reason text, roles text[],
  store_id uuid, store_name text, store_slug text, paid_orders bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  term text := btrim(coalesce(search, ''));
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  term := replace(replace(replace(left(term, 100), '\', '\\'), '%', '\%'), '_', '\_');
  return query
    select p.id, p.display_name, u.email::text, p.phone, p.created_at, p.suspended_at, p.suspended_reason,
           coalesce((select array_agg(r.role::text order by r.role) from public.user_roles r where r.user_id = p.id), '{}'),
           s.id, s.name, s.slug,
           (select count(*) from public.orders o where o.buyer_id = p.id and o.status = 'paid')
      from public.profiles p
      join auth.users u on u.id = p.id
      left join public.stores s on s.owner_id = p.id
     where term = ''
        or p.display_name ilike '%' || term || '%'
        or u.email ilike '%' || term || '%'
        or p.phone ilike '%' || term || '%'
        or s.name ilike '%' || term || '%'
     order by p.created_at desc
     limit greatest(1, least(coalesce(max_rows, 50), 200));
end;
$$;

create function public.admin_set_user_suspended(target_user uuid, suspend boolean, reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  why  text := private.require_reason(reason);
  prof public.profiles%rowtype;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  if target_user = auth.uid() then raise exception 'CANNOT_SUSPEND_SELF'; end if;
  if exists (select 1 from public.user_roles where user_id = target_user) and suspend then
    raise exception 'CANNOT_SUSPEND_STAFF';   -- remove their staff role first (SQL editor)
  end if;

  select * into prof from public.profiles where id = target_user for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;

  if suspend then
    update public.profiles set suspended_at = coalesce(suspended_at, now()), suspended_reason = why where id = target_user;
    update public.stores set status = 'suspended', updated_at = now() where owner_id = target_user and status = 'active';
    perform private.notify(target_user, 'account_suspended', '⛔ Your account has been suspended',
      'Reason: ' || why || ' — contact support if you think this is a mistake.', '/help/contact?topic=account');
  else
    update public.profiles set suspended_at = null, suspended_reason = null where id = target_user;
    update public.stores set status = 'active', updated_at = now() where owner_id = target_user and status = 'suspended';
    perform private.notify(target_user, 'account_restored', '✅ Your account is active again', why, '/account');
  end if;

  perform private.log_admin_action(case when suspend then 'user.suspend' else 'user.unsuspend' end,
    'user', target_user, coalesce(prof.display_name, (select u.email::text from auth.users u where u.id = target_user)), why);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Stores (admins and moderators)
-- ---------------------------------------------------------------------
create function public.admin_search_stores(search text default null, only_status text default null, max_rows integer default 50)
returns table (
  id uuid, name text, slug text, city text, status text, verification_status text,
  owner_id uuid, owner_name text, created_at timestamptz, active_listings bigint, paid_orders bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  term text := btrim(coalesce(search, ''));
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  term := replace(replace(replace(left(term, 100), '\', '\\'), '%', '\%'), '_', '\_');
  return query
    select s.id, s.name, s.slug, s.city, s.status::text, s.verification_status::text,
           s.owner_id, p.display_name, s.created_at,
           (select count(*) from public.listings l where l.store_id = s.id and l.status = 'active'),
           (select count(*) from public.seller_orders so where so.store_id = s.id and so.status not in ('awaiting_payment', 'cancelled'))
      from public.stores s
      join public.profiles p on p.id = s.owner_id
     where (only_status is null or s.status::text = only_status)
       and (term = '' or s.name ilike '%' || term || '%' or s.slug ilike '%' || term || '%' or p.display_name ilike '%' || term || '%')
     order by s.created_at desc
     limit greatest(1, least(coalesce(max_rows, 50), 200));
end;
$$;

create function public.admin_set_store_status(target_store uuid, new_status text, reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := private.require_reason(reason);
  st  public.stores%rowtype;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  if new_status not in ('active', 'suspended') then raise exception 'INVALID_STATUS'; end if;
  select * into st from public.stores where id = target_store for update;
  if not found then raise exception 'STORE_NOT_FOUND'; end if;
  if new_status = 'active' and private.is_suspended(st.owner_id) then
    raise exception 'OWNER_SUSPENDED';   -- unsuspend the account instead
  end if;
  if st.status::text = new_status then return; end if;

  update public.stores set status = new_status::public.store_status, updated_at = now() where id = st.id;
  perform private.notify(st.owner_id,
    case when new_status = 'suspended' then 'store_suspended' else 'store_restored' end,
    case when new_status = 'suspended' then '⛔ Your store has been suspended' else '✅ Your store is visible again' end,
    'Store "' || st.name || '": ' || why,
    case when new_status = 'suspended' then '/help/contact?topic=selling' else '/seller' end);
  perform private.log_admin_action(case when new_status = 'suspended' then 'store.suspend' else 'store.reactivate' end,
    'store', st.id, st.name, why);
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Listings (admins and moderators)
-- ---------------------------------------------------------------------
create function public.admin_search_listings(search text default null, only_status text default null, max_rows integer default 50)
returns table (
  id uuid, title text, slug text, status text, department text, price_minor bigint,
  store_id uuid, store_name text, store_slug text, store_status text, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  term text := btrim(coalesce(search, ''));
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  term := replace(replace(replace(left(term, 100), '\', '\\'), '%', '\%'), '_', '\_');
  return query
    select l.id, l.title, l.slug, l.status::text, l.department::text, l.price_minor,
           s.id, s.name, s.slug, s.status::text, l.created_at
      from public.listings l
      join public.stores s on s.id = l.store_id
     where (only_status is null or l.status::text = only_status)
       and (term = '' or l.title ilike '%' || term || '%' or s.name ilike '%' || term || '%')
     order by l.created_at desc
     limit greatest(1, least(coalesce(max_rows, 50), 200));
end;
$$;

create function public.admin_set_listing_removed(target_listing uuid, remove boolean, reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := private.require_reason(reason);
  l   record;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  select li.id, li.title, li.status, s.owner_id into l
    from public.listings li join public.stores s on s.id = li.store_id
   where li.id = target_listing for update of li;
  if not found then raise exception 'LISTING_NOT_FOUND'; end if;

  if remove then
    if l.status = 'removed' then return; end if;
    update public.listings set status = 'removed' where id = l.id;
    -- stop any running promotion (no refund in this prototype)
    update public.promotions set status = 'ended' where listing_id = l.id and status = 'active';
    perform private.notify(l.owner_id, 'listing_removed', '⛔ A listing was removed by Merkeb',
      '"' || l.title || '": ' || why, '/seller/listings');
  else
    if l.status <> 'removed' then return; end if;
    update public.listings set status = 'paused' where id = l.id;   -- seller decides when to publish again
    perform private.notify(l.owner_id, 'listing_restored', '✅ A listing was restored',
      '"' || l.title || '" is paused — you can publish it again. ' || why, '/seller/listings');
  end if;
  perform private.log_admin_action(case when remove then 'listing.remove' else 'listing.restore' end,
    'listing', l.id, l.title, why);
end;
$$;

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke all on function public.admin_dashboard_stats() from public, anon;
revoke all on function public.admin_search_users(text, integer) from public, anon;
revoke all on function public.admin_set_user_suspended(uuid, boolean, text) from public, anon;
revoke all on function public.admin_search_stores(text, text, integer) from public, anon;
revoke all on function public.admin_set_store_status(uuid, text, text) from public, anon;
revoke all on function public.admin_search_listings(text, text, integer) from public, anon;
revoke all on function public.admin_set_listing_removed(uuid, boolean, text) from public, anon;
grant execute on function public.admin_dashboard_stats() to authenticated;
grant execute on function public.admin_search_users(text, integer) to authenticated;
grant execute on function public.admin_set_user_suspended(uuid, boolean, text) to authenticated;
grant execute on function public.admin_search_stores(text, text, integer) to authenticated;
grant execute on function public.admin_set_store_status(uuid, text, text) to authenticated;
grant execute on function public.admin_search_listings(text, text, integer) to authenticated;
grant execute on function public.admin_set_listing_removed(uuid, boolean, text) to authenticated;
revoke all on function private.is_suspended(uuid) from public, anon, authenticated;
