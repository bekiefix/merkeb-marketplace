-- =====================================================================
-- MERKEB — Migration 0019: reports and moderation
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0018.
--
--  • Staff (admin/moderator) review MESSAGE REPORTS. They can read a
--    conversation ONLY through a report, and every reading is logged.
--  • Anyone signed in can report a REVIEW; staff can hide/restore reviews
--    (store and listing ratings update automatically).
--  • Admins can see referral activity and CANCEL suspicious rewards.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Message reports: resolution details + staff block
-- ---------------------------------------------------------------------
alter table public.message_reports add column resolved_by uuid references auth.users (id) on delete set null;
alter table public.message_reports add column resolved_at timestamptz;
alter table public.message_reports add column resolution text check (resolution in ('dismissed', 'warned', 'blocked'));
alter table public.message_reports add column resolution_note text;

alter table public.conversations drop constraint conversations_blocked_by_check;
alter table public.conversations add constraint conversations_blocked_by_check
  check (blocked_by in ('buyer', 'seller', 'staff'));

create function public.admin_list_message_reports(only_status text default 'open', max_rows integer default 100)
returns table (
  id uuid, reason text, details text, status text, created_at timestamptz,
  resolution text, resolution_note text, resolved_at timestamptz,
  conversation_id uuid, store_name text, buyer_name text,
  reporter_role text, reported_user_id uuid, reported_name text, reported_suspended boolean,
  conversation_blocked boolean, earlier_reports bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  return query
    with r as (
      select mr.*, c.buyer_id, c.buyer_name, c.blocked_by, s.name as sname, s.owner_id,
             case when mr.reporter_id = c.buyer_id then 'buyer' else 'seller' end as rrole
        from public.message_reports mr
        join public.conversations c on c.id = mr.conversation_id
        join public.stores s on s.id = c.store_id
       where only_status is null or mr.status::text = only_status
    )
    select r.id, r.reason::text, r.details, r.status::text, r.created_at,
           r.resolution, r.resolution_note, r.resolved_at,
           r.conversation_id, r.sname, r.buyer_name, r.rrole,
           case when r.rrole = 'buyer' then r.owner_id else r.buyer_id end,
           case when r.rrole = 'buyer' then 'Seller of ' || r.sname else r.buyer_name end,
           private.is_suspended(case when r.rrole = 'buyer' then r.owner_id else r.buyer_id end),
           r.blocked_by is not null,
           (select count(*) from public.message_reports x
              join public.conversations c2 on c2.id = x.conversation_id
              join public.stores s2 on s2.id = c2.store_id
             where x.id <> r.id
               and (case when r.rrole = 'buyer' then s2.owner_id = r.owner_id and x.reporter_id = c2.buyer_id
                         else c2.buyer_id = r.buyer_id and x.reporter_id <> c2.buyer_id end))
      from r
     order by r.created_at asc
     limit greatest(1, least(coalesce(max_rows, 100), 300));
end;
$$;

-- Read the reported conversation (logged every time)
create function public.admin_read_reported_conversation(target_report uuid)
returns table (id uuid, sender_role text, body text, has_photo boolean, is_reported_message boolean, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  rep public.message_reports%rowtype;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  select * into rep from public.message_reports where message_reports.id = target_report;
  if not found then raise exception 'REPORT_NOT_FOUND'; end if;
  perform private.log_admin_action('report.read_conversation', 'report', rep.id, null, null,
    jsonb_build_object('conversation_id', rep.conversation_id));
  return query
    select m.id, m.sender_role, m.body, m.attachment_path is not null, m.id = rep.message_id, m.created_at
      from public.messages m
     where m.conversation_id = rep.conversation_id
     order by m.created_at desc
     limit 100;
end;
$$;

create function public.admin_resolve_message_report(target_report uuid, decision text, reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  why      text := private.require_reason(reason);
  rep      public.message_reports%rowtype;
  conv     public.conversations%rowtype;
  owner    uuid;
  reported uuid;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  if decision not in ('dismiss', 'warn', 'block') then raise exception 'INVALID_DECISION'; end if;
  select * into rep from public.message_reports where id = target_report for update;
  if not found then raise exception 'REPORT_NOT_FOUND'; end if;
  if rep.status <> 'open' then raise exception 'ALREADY_RESOLVED'; end if;
  select * into conv from public.conversations where id = rep.conversation_id for update;
  select s.owner_id into owner from public.stores s where s.id = conv.store_id;
  reported := case when rep.reporter_id = conv.buyer_id then owner else conv.buyer_id end;

  update public.message_reports
     set status = case when decision = 'dismiss' then 'dismissed'::public.report_status else 'reviewed'::public.report_status end,
         resolution = case decision when 'dismiss' then 'dismissed' when 'warn' then 'warned' else 'blocked' end,
         resolution_note = why, resolved_by = auth.uid(), resolved_at = now()
   where id = rep.id;

  if decision in ('warn', 'block') then
    perform private.notify(reported, 'moderation_warning', '⚠️ Warning from Merkeb',
      why || ' — repeated problems can lead to account suspension.', '/help#safety');
  end if;
  if decision = 'block' then
    update public.conversations set blocked_by = 'staff', blocked_at = now() where id = conv.id;
  end if;
  perform private.notify(rep.reporter_id, 'report_reviewed', 'Thanks — we reviewed your report',
    case when decision = 'dismiss' then 'We looked at the conversation and found no rule was broken.'
         else 'We took action. Thank you for helping keep Merkeb safe.' end,
    '/messages/' || conv.id);
  perform private.log_admin_action('report.' || decision, 'report', rep.id, null, why,
    jsonb_build_object('conversation_id', conv.id, 'reported_user', reported));
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Reviews: reports, hide and restore
-- ---------------------------------------------------------------------
alter table public.reviews add column hidden_at timestamptz;
alter table public.reviews add column hidden_reason text;

create table public.review_reports (
  id           uuid primary key default gen_random_uuid(),
  review_id    uuid not null references public.reviews (id) on delete cascade,
  reporter_id  uuid not null references auth.users (id) on delete cascade,
  reason       text not null check (reason in ('fake', 'offensive', 'personal_info', 'not_about_product', 'other')),
  details      text check (char_length(details) <= 1000),
  status       text not null default 'open' check (status in ('open', 'reviewed', 'dismissed')),
  created_at   timestamptz not null default now(),
  unique (review_id, reporter_id)
);
create index review_reports_status_idx on public.review_reports (status, created_at);

alter table public.review_reports enable row level security;
create policy "Reporters see their own review reports"
  on public.review_reports for select to authenticated
  using (reporter_id = (select auth.uid()));
grant select on public.review_reports to authenticated;

create function public.report_review(target_review uuid, report_reason text, report_details text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  rid uuid;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  if report_reason not in ('fake', 'offensive', 'personal_info', 'not_about_product', 'other') then raise exception 'INVALID_REASON'; end if;
  if not exists (select 1 from public.reviews where id = target_review and status = 'published') then raise exception 'REVIEW_NOT_FOUND'; end if;
  if exists (select 1 from public.reviews where id = target_review and buyer_id = auth.uid()) then raise exception 'OWN_REVIEW'; end if;
  if (select count(*) from public.review_reports where reporter_id = auth.uid() and created_at > now() - interval '1 day') >= 10 then
    raise exception 'TOO_MANY_REPORTS';
  end if;
  insert into public.review_reports (review_id, reporter_id, reason, details)
  values (target_review, auth.uid(), report_reason, left(nullif(btrim(report_details), ''), 1000))
  on conflict (review_id, reporter_id) do nothing
  returning id into rid;
  if rid is null then raise exception 'ALREADY_REPORTED'; end if;
  return rid;
end;
$$;

create function public.admin_list_reviews(only_filter text default 'reported', max_rows integer default 100)
returns table (
  id uuid, rating smallint, comment text, reviewer_name text, status text, created_at timestamptz,
  hidden_reason text, store_name text, store_slug text, listing_title text,
  open_reports bigint, report_reasons text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  return query
    select rv.id, rv.rating, rv.comment, rv.reviewer_name, rv.status::text, rv.created_at, rv.hidden_reason,
           s.name, s.slug, l.title,
           (select count(*) from public.review_reports rr where rr.review_id = rv.id and rr.status = 'open'),
           coalesce((select array_agg(distinct rr.reason) from public.review_reports rr where rr.review_id = rv.id and rr.status = 'open'), '{}')
      from public.reviews rv
      join public.stores s on s.id = rv.store_id
      left join public.listings l on l.id = rv.listing_id
     where case only_filter
             when 'reported' then exists (select 1 from public.review_reports rr where rr.review_id = rv.id and rr.status = 'open')
             when 'hidden' then rv.status = 'hidden'
             when 'low' then rv.status = 'published' and rv.rating <= 2
             else true
           end
     order by rv.created_at desc
     limit greatest(1, least(coalesce(max_rows, 100), 300));
end;
$$;

create function public.admin_set_review_hidden(target_review uuid, hide boolean, reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := private.require_reason(reason);
  rv  public.reviews%rowtype;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  select * into rv from public.reviews where id = target_review for update;
  if not found then raise exception 'REVIEW_NOT_FOUND'; end if;

  if hide then
    update public.reviews set status = 'hidden', hidden_at = now(), hidden_reason = why where id = rv.id and status <> 'hidden';
    update public.review_reports set status = 'reviewed' where review_id = rv.id and status = 'open';
    perform private.notify(rv.buyer_id, 'review_hidden', 'Your review was hidden',
      'It broke the review rules: ' || why, '/orders');
  else
    update public.reviews set status = 'published', hidden_at = null, hidden_reason = null where id = rv.id and status <> 'published';
    update public.review_reports set status = 'dismissed' where review_id = rv.id and status = 'open';
  end if;
  perform private.log_admin_action(case when hide then 'review.hide' else 'review.keep' end,
    'review', rv.id, rv.reviewer_name || ' (' || rv.rating || '★)', why);
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Referral rewards: review and cancel (admins only)
-- ---------------------------------------------------------------------
alter table public.vouchers drop constraint vouchers_status_check;
alter table public.vouchers add constraint vouchers_status_check
  check (status in ('available', 'reserved', 'used', 'cancelled'));
alter table public.vouchers add column cancelled_reason text;

create function public.admin_list_referrals(max_rows integer default 100)
returns table (
  referral_id uuid, created_at timestamptz, status text,
  inviter_id uuid, inviter_name text, inviter_email text, inviter_total_invites bigint,
  friend_name text, friend_email text, first_order_total_minor bigint,
  vouchers jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  return query
    select r.id, r.created_at, r.status,
           r.referrer_id, pi.display_name, ui.email::text,
           (select count(*) from public.referrals x where x.referrer_id = r.referrer_id),
           pf.display_name, uf.email::text,
           o.total_minor,
           coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'owner', case when v.user_id = r.referrer_id then 'inviter' else 'friend' end,
                                                         'status', v.status, 'amount_minor', v.amount_minor) order by v.created_at)
                       from public.vouchers v where v.referral_id = r.id), '[]'::jsonb)
      from public.referrals r
      join public.profiles pi on pi.id = r.referrer_id
      join auth.users ui on ui.id = r.referrer_id
      join public.profiles pf on pf.id = r.referred_id
      join auth.users uf on uf.id = r.referred_id
      left join public.orders o on o.id = r.first_order_id
     order by r.created_at desc
     limit greatest(1, least(coalesce(max_rows, 100), 300));
end;
$$;

create function public.admin_cancel_voucher(target_voucher uuid, reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := private.require_reason(reason);
  v   public.vouchers%rowtype;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED'; end if;
  select * into v from public.vouchers where id = target_voucher for update;
  if not found then raise exception 'VOUCHER_NOT_FOUND'; end if;
  if v.status <> 'available' then raise exception 'VOUCHER_NOT_CANCELLABLE'; end if;  -- used or in an unpaid order
  update public.vouchers set status = 'cancelled', cancelled_reason = why where id = v.id;
  perform private.notify(v.user_id, 'reward_cancelled', 'A Merkeb reward was cancelled', why, '/account/referrals');
  perform private.log_admin_action('voucher.cancel', 'voucher', v.id, (v.amount_minor / 100)::text || ' birr reward', why);
end;
$$;

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke all on function public.admin_list_message_reports(text, integer) from public, anon;
revoke all on function public.admin_read_reported_conversation(uuid) from public, anon;
revoke all on function public.admin_resolve_message_report(uuid, text, text) from public, anon;
revoke all on function public.report_review(uuid, text, text) from public, anon;
revoke all on function public.admin_list_reviews(text, integer) from public, anon;
revoke all on function public.admin_set_review_hidden(uuid, boolean, text) from public, anon;
revoke all on function public.admin_list_referrals(integer) from public, anon;
revoke all on function public.admin_cancel_voucher(uuid, text) from public, anon;
grant execute on function public.admin_list_message_reports(text, integer) to authenticated;
grant execute on function public.admin_read_reported_conversation(uuid) to authenticated;
grant execute on function public.admin_resolve_message_report(uuid, text, text) to authenticated;
grant execute on function public.report_review(uuid, text, text) to authenticated;
grant execute on function public.admin_list_reviews(text, integer) to authenticated;
grant execute on function public.admin_set_review_hidden(uuid, boolean, text) to authenticated;
grant execute on function public.admin_list_referrals(integer) to authenticated;
grant execute on function public.admin_cancel_voucher(uuid, text) to authenticated;
