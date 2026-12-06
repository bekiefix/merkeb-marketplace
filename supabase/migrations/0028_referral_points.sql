-- =====================================================================
-- MARZENEB — Migration 0028: invite friends → Marzeneb points → birr
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0027.
--
--  • An invite COUNTS when the invited friend's order of at least the
--    admin's minimum (default 200 birr) is completed (delivered + confirmed).
--  • The INVITER earns points only after they themselves completed at least
--    one purchase on Marzeneb. Points earned before that wait and are paid
--    as soon as the inviter's first purchase is completed.
--  • Points are worth birr at the admin's rate. Users request a withdrawal
--    to telebirr/bank (admin minimum); an admin sends the money and marks
--    it paid (or rejects it → points come back).
--  • Milestones (100 / 1,000 / 10,000 / 100,000 invites — editable) give
--    extra points (money) or a gift that the admin hands over.
--  • Monthly competitions: admins create them with prizes; the board shows
--    first name + initial and the count only.
--  • One level only: nobody earns from their friends' friends.
--  • The old voucher rewards stop for new invites (existing vouchers stay usable).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Programme settings (admin)
-- ---------------------------------------------------------------------
create table public.referral_program (
  id                     boolean primary key default true check (id),
  enabled                boolean not null default true,
  points_per_invite      integer not null default 100 check (points_per_invite between 0 and 1000000),
  welcome_points         integer not null default 0   check (welcome_points between 0 and 1000000),   -- for the invited friend
  point_value_minor      integer not null default 100 check (point_value_minor between 1 and 100000),  -- 100 = 1 point is worth 1 birr
  friend_min_order_minor bigint  not null default 20000 check (friend_min_order_minor between 0 and 100000000),
  min_withdraw_points    integer not null default 500 check (min_withdraw_points between 1 and 100000000),
  updated_at             timestamptz not null default now(),
  updated_by             uuid references auth.users (id) on delete set null
);
insert into public.referral_program (id) values (true);
alter table public.referral_program enable row level security;
create policy "Everyone sees the programme rules" on public.referral_program for select to anon, authenticated using (true);
revoke all on public.referral_program from anon, authenticated;
grant select (enabled, points_per_invite, welcome_points, point_value_minor, friend_min_order_minor, min_withdraw_points)
  on public.referral_program to anon, authenticated;

alter table public.admin_audit_log drop constraint admin_audit_log_target_type_check;
alter table public.admin_audit_log add constraint admin_audit_log_target_type_check
  check (target_type in ('user', 'store', 'listing', 'review', 'report', 'voucher', 'dispute', 'verification', 'order',
                         'settings', 'courier', 'delivery', 'promotion', 'referral'));

create function public.admin_update_referral_program(
  is_enabled boolean, per_invite integer, welcome integer, point_value integer, friend_min bigint, min_withdraw integer, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  why text;
  old public.referral_program%rowtype;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  select * into old from public.referral_program where id for update;
  update public.referral_program
     set enabled = is_enabled, points_per_invite = per_invite, welcome_points = welcome, point_value_minor = point_value,
         friend_min_order_minor = friend_min, min_withdraw_points = min_withdraw, updated_at = now(), updated_by = auth.uid()
   where id;
  perform private.log_admin_action('referral_program_changed', 'settings', null, 'Invite programme', why,
    jsonb_build_object('before', to_jsonb(old) - 'id' - 'updated_by' - 'updated_at',
                       'after', jsonb_build_object('enabled', is_enabled, 'points_per_invite', per_invite, 'welcome_points', welcome,
                                                   'point_value_minor', point_value, 'friend_min_order_minor', friend_min, 'min_withdraw_points', min_withdraw)));
exception
  when check_violation then raise exception 'INVALID_SETTING' using errcode = 'check_violation';
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Points ledger (balance = sum of points)
-- ---------------------------------------------------------------------
create table public.referral_points (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  points        integer not null check (points <> 0),
  kind          text not null check (kind in ('invite', 'welcome', 'milestone', 'withdrawal', 'withdrawal_returned', 'adjustment', 'competition')),
  referral_id   uuid references public.referrals (id) on delete set null,
  note          text check (char_length(note) <= 300),
  created_at    timestamptz not null default now()
);
create index referral_points_user_idx on public.referral_points (user_id, created_at desc);
alter table public.referral_points enable row level security;
create policy "Users see their own points" on public.referral_points for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));
revoke all on public.referral_points from anon, authenticated;
grant select on public.referral_points to authenticated;

create function private.points_balance(uid uuid)
returns integer language sql stable security definer set search_path = ''
as $$ select coalesce(sum(points), 0)::integer from public.referral_points where user_id = uid; $$;
revoke all on function private.points_balance(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Who may earn, and when an invite counts
-- ---------------------------------------------------------------------
alter table public.referrals drop constraint referrals_status_check;
alter table public.referrals add constraint referrals_status_check
  check (status in ('signed_up', 'qualified', 'rewarded', 'not_rewarded'));
alter table public.referrals add column qualified_at timestamptz;
grant select (qualified_at) on public.referrals to authenticated;

-- At least one completed purchase on Marzeneb
create function private.has_completed_purchase(uid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.seller_orders so join public.orders o on o.id = so.order_id
                  where o.buyer_id = uid and so.status = 'completed');
$$;
revoke all on function private.has_completed_purchase(uuid) from public, anon, authenticated;

-- Milestones: extra points ("money") or a gift
create table public.referral_milestones (
  id            uuid primary key default gen_random_uuid(),
  invites       integer not null unique check (invites > 0),
  reward_kind   text not null check (reward_kind in ('points', 'gift')),
  reward_points integer not null default 0 check (reward_points >= 0),
  gift          text check (char_length(gift) <= 200),
  active        boolean not null default true,
  check (reward_kind <> 'gift' or char_length(btrim(coalesce(gift, ''))) >= 2)
);
insert into public.referral_milestones (invites, reward_kind, reward_points, gift) values
  (100, 'points', 2000, null),
  (1000, 'points', 30000, null),
  (10000, 'gift', 0, 'Smartphone'),
  (100000, 'gift', 0, 'Grand prize — announced by Marzeneb');
alter table public.referral_milestones enable row level security;
create policy "Everyone sees the milestones" on public.referral_milestones for select to anon, authenticated using (true);
revoke all on public.referral_milestones from anon, authenticated;
grant select on public.referral_milestones to anon, authenticated;

create table public.referral_milestone_awards (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  milestone_id  uuid not null references public.referral_milestones (id) on delete cascade,
  invites       integer not null,
  reward_kind   text not null,
  reward_points integer not null default 0,
  gift          text,
  status        text not null default 'pending' check (status in ('pending', 'given')),
  given_note    text check (char_length(given_note) <= 500),
  created_at    timestamptz not null default now(),
  given_at      timestamptz,
  unique (user_id, milestone_id)
);
alter table public.referral_milestone_awards enable row level security;
create policy "Users see their awards" on public.referral_milestone_awards for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));
revoke all on public.referral_milestone_awards from anon, authenticated;
grant select on public.referral_milestone_awards to authenticated;

-- Pay the inviter for every invite that is waiting, then check milestones
create function private.pay_inviter(inviter uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  cfg   public.referral_program%rowtype;
  r     record;
  total integer;
  m     record;
  n     integer := 0;
begin
  select * into cfg from public.referral_program where id;
  if not cfg.enabled or not private.has_completed_purchase(inviter) then return; end if;

  for r in select * from public.referrals where referrer_id = inviter and status = 'qualified' for update loop
    update public.referrals set status = 'rewarded', rewarded_at = now() where id = r.id;
    if cfg.points_per_invite > 0 then
      insert into public.referral_points (user_id, points, kind, referral_id, note)
      values (inviter, cfg.points_per_invite, 'invite', r.id, 'Invite: ' || r.referred_name);
    end if;
    n := n + 1;
  end loop;
  if n = 0 then return; end if;

  perform private.notify(inviter, 'referral_points', '🎉 You earned ' || (n * cfg.points_per_invite) || ' Marzeneb points',
    case when n = 1 then 'A friend you invited completed their order.' else n || ' friends you invited completed their orders.' end,
    '/account/referrals');

  -- Milestones
  select count(*) into total from public.referrals where referrer_id = inviter and status = 'rewarded';
  for m in select * from public.referral_milestones x
            where x.active and x.invites <= total
              and not exists (select 1 from public.referral_milestone_awards a where a.user_id = inviter and a.milestone_id = x.id)
            order by x.invites loop
    insert into public.referral_milestone_awards (user_id, milestone_id, invites, reward_kind, reward_points, gift, status, given_at)
    values (inviter, m.id, m.invites, m.reward_kind, m.reward_points, m.gift,
            case when m.reward_kind = 'points' then 'given' else 'pending' end,
            case when m.reward_kind = 'points' then now() end);
    if m.reward_kind = 'points' and m.reward_points > 0 then
      insert into public.referral_points (user_id, points, kind, note) values (inviter, m.reward_points, 'milestone', m.invites || ' invites milestone');
    end if;
    perform private.notify(inviter, 'referral_milestone', '🏆 ' || m.invites || ' friends invited!',
      case when m.reward_kind = 'points' then 'You got ' || m.reward_points || ' bonus points.'
           else 'You won: ' || m.gift || '. Marzeneb will contact you.' end, '/account/referrals');
  end loop;
end;
$$;
revoke all on function private.pay_inviter(uuid) from public, anon, authenticated;

-- A seller part of an order was completed → maybe the buyer was invited,
-- and maybe the buyer is an inviter whose first purchase unlocks rewards.
create function private.referral_on_completed()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  buyer    uuid;
  cfg      public.referral_program%rowtype;
  r        public.referrals%rowtype;
  spent    bigint;
begin
  if not (new.status = 'completed' and old.status <> 'completed') then return null; end if;
  select o.buyer_id into buyer from public.orders o where o.id = new.order_id;
  select * into cfg from public.referral_program where id;
  if not cfg.enabled then return null; end if;

  -- 1) Was this buyer invited? Count it once their completed order reaches the minimum.
  select * into r from public.referrals where referred_id = buyer and status = 'signed_up' for update;
  if found then
    select coalesce(sum(so.subtotal_minor - so.discount_minor - so.refunded_minor), 0) into spent
      from public.seller_orders so where so.order_id = new.order_id and so.status = 'completed';
    if spent >= cfg.friend_min_order_minor then
      update public.referrals set status = 'qualified', qualified_at = now(), first_order_id = new.order_id where id = r.id;
      if cfg.welcome_points > 0 then
        insert into public.referral_points (user_id, points, kind, referral_id, note)
        values (buyer, cfg.welcome_points, 'welcome', r.id, 'Welcome bonus');
        perform private.notify(buyer, 'referral_points', '🎁 Welcome bonus: ' || cfg.welcome_points || ' Marzeneb points',
          'Thanks for joining Marzeneb with a friend''s invite.', '/account/referrals');
      end if;
      perform private.pay_inviter(r.referrer_id);
    end if;
  end if;

  -- 2) This buyer may be an inviter whose first completed purchase unlocks waiting rewards
  perform private.pay_inviter(buyer);
  return null;
end;
$$;
create trigger seller_orders_referral_completed after update of status on public.seller_orders
  for each row execute function private.referral_on_completed();

-- The old "voucher on first paid order" reward stops (existing vouchers stay usable)
create or replace function private.reward_referral()
returns trigger language plpgsql security definer set search_path = ''
as $$ begin return null; end; $$;

-- ---------------------------------------------------------------------
-- 4. Withdrawals (admin sends the money by hand)
-- ---------------------------------------------------------------------
create table public.referral_withdrawals (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  points          integer not null check (points > 0),
  amount_minor    bigint not null check (amount_minor > 0),
  method          text not null check (method in ('telebirr', 'cbe', 'cbe_birr', 'awash', 'dashen', 'abyssinia',
                                                  'coop', 'oromia', 'amhara', 'mpesa', 'other')),
  provider_name   text check (char_length(provider_name) <= 60),
  account_name    text not null check (char_length(account_name) between 2 and 80),
  account_number  text not null check (account_number ~ '^[0-9+][0-9 -]{3,39}$'),
  status          text not null default 'requested' check (status in ('requested', 'paid', 'rejected')),
  admin_reference text check (char_length(admin_reference) <= 80),
  admin_note      text check (char_length(admin_note) <= 500),
  decided_by      uuid references auth.users (id) on delete set null,
  decided_at      timestamptz,
  created_at      timestamptz not null default now(),
  check (method <> 'other' or char_length(btrim(coalesce(provider_name, ''))) >= 2)
);
create index referral_withdrawals_status_idx on public.referral_withdrawals (status, created_at);
alter table public.referral_withdrawals enable row level security;
create policy "Users see their withdrawals" on public.referral_withdrawals for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));
revoke all on public.referral_withdrawals from anon, authenticated;
grant select on public.referral_withdrawals to authenticated;

create function public.request_points_withdrawal(points integer, method text, account_name text, account_number text, provider_name text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me      uuid := auth.uid();
  cfg     public.referral_program%rowtype;
  new_id  uuid;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if private.is_suspended(me) then raise exception 'ACCOUNT_SUSPENDED' using errcode = 'insufficient_privilege'; end if;
  perform pg_advisory_xact_lock(hashtext('points:' || me::text));   -- one withdrawal at a time per user
  select * into cfg from public.referral_program where id;
  if points is null or points < cfg.min_withdraw_points then raise exception 'BELOW_MINIMUM' using errcode = 'check_violation'; end if;
  if points > private.points_balance(me) then raise exception 'NOT_ENOUGH_POINTS' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.referral_withdrawals w where w.user_id = me and w.status = 'requested') then
    raise exception 'WITHDRAWAL_PENDING' using errcode = 'check_violation';
  end if;
  if method is distinct from 'other' then provider_name := null; end if;

  insert into public.referral_withdrawals (user_id, points, amount_minor, method, provider_name, account_name, account_number)
  values (me, points, points::bigint * cfg.point_value_minor, method, nullif(btrim(coalesce(provider_name, '')), ''),
          btrim(account_name), regexp_replace(btrim(account_number), '\s+', ' ', 'g'))
  returning id into new_id;
  insert into public.referral_points (user_id, points, kind, note) values (me, -points, 'withdrawal', 'Withdrawal request');
  return new_id;
exception
  when check_violation then
    if sqlerrm in ('BELOW_MINIMUM', 'NOT_ENOUGH_POINTS', 'WITHDRAWAL_PENDING') then raise; end if;
    raise exception 'INVALID_ACCOUNT' using errcode = 'check_violation';
end;
$$;

create function public.admin_decide_withdrawal(target_withdrawal uuid, decision text, note text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  w   public.referral_withdrawals%rowtype;
  msg text := btrim(coalesce(note, ''));
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  select * into w from public.referral_withdrawals where id = target_withdrawal for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  if w.status <> 'requested' then raise exception 'ALREADY_DECIDED' using errcode = 'check_violation'; end if;
  if char_length(msg) < 3 then raise exception 'REASON_REQUIRED' using errcode = 'check_violation'; end if;

  if decision = 'paid' then
    update public.referral_withdrawals set status = 'paid', admin_reference = left(msg, 80), decided_by = auth.uid(), decided_at = now() where id = w.id;
    perform private.notify(w.user_id, 'referral_withdrawal', '💸 Your points were paid out',
      to_char(w.amount_minor / 100.0, 'FM999,999,990.00') || ' ETB was sent to your ' || w.method || ' account (ref. ' || left(msg, 80) || ').', '/account/referrals');
  elsif decision = 'rejected' then
    update public.referral_withdrawals set status = 'rejected', admin_note = left(msg, 500), decided_by = auth.uid(), decided_at = now() where id = w.id;
    insert into public.referral_points (user_id, points, kind, note) values (w.user_id, w.points, 'withdrawal_returned', 'Withdrawal not paid: ' || left(msg, 200));
    perform private.notify(w.user_id, 'referral_withdrawal', '↩️ Withdrawal not paid — points returned', msg, '/account/referrals');
  else
    raise exception 'INVALID_DECISION' using errcode = 'check_violation';
  end if;
  perform private.log_admin_action('withdrawal_' || decision, 'referral', w.id,
    to_char(w.amount_minor / 100.0, 'FM999,999,990.00') || ' ETB', msg);
  return decision;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Admin tools: milestones, gifts, point corrections
-- ---------------------------------------------------------------------
create function public.admin_save_milestone(target uuid, invites integer, reward_kind text, reward_points integer, gift text, is_active boolean)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare out_id uuid;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  if target is null then
    insert into public.referral_milestones (invites, reward_kind, reward_points, gift, active)
    values (invites, reward_kind, coalesce(reward_points, 0), nullif(btrim(coalesce(gift, '')), ''), coalesce(is_active, true))
    returning id into out_id;
  else
    update public.referral_milestones m
       set invites = admin_save_milestone.invites, reward_kind = admin_save_milestone.reward_kind,
           reward_points = coalesce(admin_save_milestone.reward_points, 0), gift = nullif(btrim(coalesce(admin_save_milestone.gift, '')), ''),
           active = coalesce(is_active, true)
     where m.id = target returning m.id into out_id;
    if out_id is null then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  end if;
  perform private.log_admin_action('milestone_saved', 'settings', out_id, invites || ' invites', reward_kind || coalesce(' ' || gift, ' ' || reward_points || ' points'));
  return out_id;
exception
  when unique_violation then raise exception 'MILESTONE_EXISTS' using errcode = 'check_violation';
  when check_violation then raise exception 'INVALID_SETTING' using errcode = 'check_violation';
end;
$$;

create function public.admin_mark_gift_given(target_award uuid, note text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare a public.referral_milestone_awards%rowtype;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  update public.referral_milestone_awards set status = 'given', given_note = left(btrim(coalesce(note, '')), 500), given_at = now()
   where id = target_award and status = 'pending' returning * into a;
  if not found then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  perform private.log_admin_action('milestone_gift_given', 'referral', a.id, coalesce(a.gift, 'Gift'), coalesce(nullif(btrim(note), ''), 'Given'));
end;
$$;

create function public.admin_adjust_points(target_user uuid, points integer, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if points is null or points = 0 or abs(points) > 100000000 then raise exception 'INVALID_SETTING' using errcode = 'check_violation'; end if;
  if points < 0 and private.points_balance(target_user) + points < 0 then raise exception 'NOT_ENOUGH_POINTS' using errcode = 'check_violation'; end if;
  insert into public.referral_points (user_id, points, kind, note) values (target_user, points, 'adjustment', left(why, 300));
  perform private.log_admin_action('points_adjusted', 'user', target_user, points || ' points', why);
  perform private.notify(target_user, 'referral_points',
    case when points > 0 then '🎁 ' || points || ' Marzeneb points added' else points || ' Marzeneb points removed' end, why, '/account/referrals');
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Competitions and leaderboards
-- ---------------------------------------------------------------------
create table public.referral_competitions (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 3 and 100),
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  prizes      text[] not null default '{}' check (cardinality(prizes) <= 10),   -- place 1, 2, 3…
  status      text not null default 'active' check (status in ('active', 'finished', 'cancelled')),
  created_at  timestamptz not null default now(),
  check (ends_at > starts_at)
);
alter table public.referral_competitions enable row level security;
create policy "Everyone sees competitions" on public.referral_competitions for select to anon, authenticated using (status <> 'cancelled');
revoke all on public.referral_competitions from anon, authenticated;
grant select on public.referral_competitions to anon, authenticated;

create function public.admin_save_competition(target uuid, title text, starts_at timestamptz, ends_at timestamptz, prizes text[], new_status text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare out_id uuid;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  if target is null then
    insert into public.referral_competitions (title, starts_at, ends_at, prizes) values (btrim(title), starts_at, ends_at, coalesce(prizes, '{}'))
    returning id into out_id;
  else
    update public.referral_competitions c
       set title = btrim(admin_save_competition.title), starts_at = admin_save_competition.starts_at, ends_at = admin_save_competition.ends_at,
           prizes = coalesce(admin_save_competition.prizes, '{}'), status = coalesce(new_status, c.status)
     where c.id = target returning c.id into out_id;
    if out_id is null then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  end if;
  perform private.log_admin_action('competition_saved', 'referral', out_id, title, 'Competition ' || coalesce(new_status, 'saved'));
  return out_id;
exception
  when check_violation then raise exception 'INVALID_SETTING' using errcode = 'check_violation';
end;
$$;

-- Public board: only "First L." and the count. Ties: who got there first.
create function public.referral_leaderboard(target_competition uuid default null, max_rows integer default 20)
returns table (place bigint, display_name text, invites bigint, is_me boolean)
language sql stable security definer set search_path = ''
as $$
  with c as (select starts_at, ends_at from public.referral_competitions where id = target_competition and status <> 'cancelled'),
  counts as (
    select r.referrer_id, count(*) as n, max(r.rewarded_at) as last_at
      from public.referrals r
     where r.status = 'rewarded'
       and (target_competition is null
            or (r.rewarded_at >= (select starts_at from c) and r.rewarded_at < (select ends_at from c)))
     group by r.referrer_id)
  select row_number() over (order by n desc, last_at asc),
         coalesce(nullif(split_part(btrim(p.display_name), ' ', 1), '') ||
                  case when split_part(btrim(p.display_name), ' ', 2) <> '' then ' ' || left(split_part(btrim(p.display_name), ' ', 2), 1) || '.' else '' end,
                  'Member'),
         n, counts.referrer_id = auth.uid()
    from counts join public.profiles p on p.id = counts.referrer_id
   where (target_competition is null or exists (select 1 from c))
   order by n desc, last_at asc
   limit greatest(1, least(coalesce(max_rows, 20), 100));
$$;

-- My numbers for the invite page
create function public.my_referral_summary()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'balance', private.points_balance(auth.uid()),
    'can_earn', private.has_completed_purchase(auth.uid()),
    'joined', (select count(*) from public.referrals where referrer_id = auth.uid()),
    'waiting', (select count(*) from public.referrals where referrer_id = auth.uid() and status = 'qualified'),
    'rewarded', (select count(*) from public.referrals where referrer_id = auth.uid() and status = 'rewarded'));
$$;

revoke all on function public.admin_update_referral_program(boolean, integer, integer, integer, bigint, integer, text) from public, anon;
revoke all on function public.request_points_withdrawal(integer, text, text, text, text) from public, anon;
revoke all on function public.admin_decide_withdrawal(uuid, text, text) from public, anon;
revoke all on function public.admin_save_milestone(uuid, integer, text, integer, text, boolean) from public, anon;
revoke all on function public.admin_mark_gift_given(uuid, text) from public, anon;
revoke all on function public.admin_adjust_points(uuid, integer, text) from public, anon;
revoke all on function public.admin_save_competition(uuid, text, timestamptz, timestamptz, text[], text) from public, anon;
revoke all on function public.my_referral_summary() from public, anon;
grant execute on function public.admin_update_referral_program(boolean, integer, integer, integer, bigint, integer, text) to authenticated;
grant execute on function public.request_points_withdrawal(integer, text, text, text, text) to authenticated;
grant execute on function public.admin_decide_withdrawal(uuid, text, text) to authenticated;
grant execute on function public.admin_save_milestone(uuid, integer, text, integer, text, boolean) to authenticated;
grant execute on function public.admin_mark_gift_given(uuid, text) to authenticated;
grant execute on function public.admin_adjust_points(uuid, integer, text) to authenticated;
grant execute on function public.admin_save_competition(uuid, text, timestamptz, timestamptz, text[], text) to authenticated;
grant execute on function public.my_referral_summary() to authenticated;
grant execute on function public.referral_leaderboard(uuid, integer) to anon, authenticated;

-- ADMIN: everything the admin page needs, with member names
create function public.admin_referral_overview()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'withdrawals', coalesce((select jsonb_agg(x order by x.created_at) from (
        select w.id, w.user_id, p.display_name, w.points, w.amount_minor, w.method, w.provider_name, w.account_name, w.account_number, w.created_at,
               private.points_balance(w.user_id) as balance_after,
               (select count(*) from public.referrals r where r.referrer_id = w.user_id and r.status = 'rewarded') as invites
          from public.referral_withdrawals w join public.profiles p on p.id = w.user_id
         where w.status = 'requested') x), '[]'::jsonb),
    'recent_withdrawals', coalesce((select jsonb_agg(x order by x.decided_at desc) from (
        select w.id, p.display_name, w.amount_minor, w.status, w.admin_reference, w.admin_note, w.decided_at
          from public.referral_withdrawals w join public.profiles p on p.id = w.user_id
         where w.status <> 'requested' order by w.decided_at desc limit 20) x), '[]'::jsonb),
    'gifts', coalesce((select jsonb_agg(x order by x.created_at) from (
        select a.id, a.user_id, p.display_name, p.phone, a.invites, a.gift, a.created_at
          from public.referral_milestone_awards a join public.profiles p on p.id = a.user_id
         where a.status = 'pending') x), '[]'::jsonb),
    'totals', jsonb_build_object(
        'points_outstanding', (select coalesce(sum(points), 0) from public.referral_points),
        'paid_minor', (select coalesce(sum(amount_minor), 0) from public.referral_withdrawals where status = 'paid'),
        'invites_counted', (select count(*) from public.referrals where status = 'rewarded'),
        'invites_waiting', (select count(*) from public.referrals where status = 'qualified')));
end;
$$;
revoke all on function public.admin_referral_overview() from public, anon;
grant execute on function public.admin_referral_overview() to authenticated;
