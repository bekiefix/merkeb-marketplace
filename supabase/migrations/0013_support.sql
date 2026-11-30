-- =====================================================================
-- MERKEB — Migration 0013: Help Center support tickets
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0012.
--
--  • Any signed-in user can open a ticket (max 5 per day).
--  • Customers see ONLY their own tickets and never staff-only notes.
--  • Staff with the "support" or "admin" role see and answer all tickets.
--  • All writes go through functions that check who you are.
-- =====================================================================

-- Is the current user support staff (support or admin role)?
create function private.is_support_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_role('support'::public.staff_role) or private.has_role('admin'::public.staff_role);
$$;
revoke all on function private.is_support_staff() from public, anon;
grant execute on function private.is_support_staff() to authenticated;

create table public.support_tickets (
  id               uuid primary key default gen_random_uuid(),
  ticket_number    text not null unique,
  user_id          uuid not null references auth.users (id) on delete cascade,
  requester_name   text not null,
  requester_email  text,
  category         text not null check (category in ('order', 'payment', 'delivery', 'digital', 'selling', 'account', 'safety', 'other')),
  subject          text not null check (char_length(subject) between 5 and 150),
  status           text not null default 'open' check (status in ('open', 'answered', 'closed')),
  seller_order_id  uuid references public.seller_orders (id) on delete set null,
  order_number     text,
  assigned_to      uuid references auth.users (id) on delete set null,
  last_reply_by    text not null default 'customer' check (last_reply_by in ('customer', 'staff')),
  last_reply_at    timestamptz not null default now(),
  closed_at        timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index support_tickets_user_idx on public.support_tickets (user_id, created_at desc);
create index support_tickets_queue_idx on public.support_tickets (status, last_reply_at);

create table public.support_messages (
  id           uuid primary key default gen_random_uuid(),
  ticket_id    uuid not null references public.support_tickets (id) on delete cascade,
  author_id    uuid references auth.users (id) on delete set null,
  author_role  text not null check (author_role in ('customer', 'staff')),
  body         text not null check (char_length(body) between 1 and 4000),
  is_internal  boolean not null default false,   -- staff-only note, hidden from the customer
  created_at   timestamptz not null default now(),
  check (not is_internal or author_role = 'staff')
);
create index support_messages_ticket_idx on public.support_messages (ticket_id, created_at);

alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;

create policy "Customers see own tickets, staff see all"
  on public.support_tickets for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_support_staff()));

create policy "Customers see public replies on own tickets, staff see all"
  on public.support_messages for select to authenticated
  using (
    (select private.is_support_staff())
    or (
      not is_internal
      and exists (select 1 from public.support_tickets t where t.id = ticket_id and t.user_id = (select auth.uid()))
    )
  );

-- Read only. No direct insert/update/delete for anyone: use the functions below.
grant select on public.support_tickets to authenticated;
grant select on public.support_messages to authenticated;

-- ---------------------------------------------------------------------
-- Open a ticket
-- ---------------------------------------------------------------------
create function public.create_support_ticket(
  ticket_category text,
  ticket_subject  text,
  ticket_body     text,
  about_order     uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me       uuid := auth.uid();
  subj     text := btrim(coalesce(ticket_subject, ''));
  msg      text := btrim(coalesce(ticket_body, ''));
  ord_no   text;
  t_id     uuid;
  my_name  text;
  my_email text;
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  if ticket_category not in ('order', 'payment', 'delivery', 'digital', 'selling', 'account', 'safety', 'other') then
    raise exception 'INVALID_CATEGORY';
  end if;
  if char_length(subj) not between 5 and 150 then raise exception 'INVALID_SUBJECT'; end if;
  if char_length(msg) not between 10 and 4000 then raise exception 'INVALID_MESSAGE'; end if;

  if (select count(*) from public.support_tickets
       where user_id = me and created_at > now() - interval '1 day') >= 5 then
    raise exception 'TOO_MANY_TICKETS';
  end if;

  -- The order must be yours: as the buyer, or as the seller (store owner)
  if about_order is not null then
    select so.order_number into ord_no
      from public.seller_orders so
      join public.orders o on o.id = so.order_id
      join public.stores s on s.id = so.store_id
     where so.id = about_order and (o.buyer_id = me or s.owner_id = me);
    if not found then raise exception 'INVALID_ORDER'; end if;
  end if;

  select coalesce(p.display_name, 'Customer') into my_name from public.profiles p where p.id = me;
  select u.email into my_email from auth.users u where u.id = me;

  insert into public.support_tickets
    (ticket_number, user_id, requester_name, requester_email, category, subject, seller_order_id, order_number)
  values (
    'ST-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
    me, coalesce(my_name, 'Customer'), my_email, ticket_category, subj, about_order, ord_no
  )
  returning id into t_id;

  insert into public.support_messages (ticket_id, author_id, author_role, body)
  values (t_id, me, 'customer', msg);

  return t_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Reply (customer on own ticket, or staff on any ticket)
-- ---------------------------------------------------------------------
create function public.reply_support_ticket(target_ticket uuid, reply_text text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me     uuid := auth.uid();
  msg    text := btrim(coalesce(reply_text, ''));
  t      public.support_tickets%rowtype;
  m_id   uuid;
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  if char_length(msg) not between 1 and 4000 then raise exception 'INVALID_MESSAGE'; end if;

  select * into t from public.support_tickets where id = target_ticket for update;
  if not found then raise exception 'TICKET_NOT_FOUND'; end if;

  if t.user_id = me then
    -- Customer: may reopen a closed ticket within 30 days
    if t.status = 'closed' and t.closed_at < now() - interval '30 days' then
      raise exception 'TICKET_CLOSED';
    end if;
    if (select count(*) from public.support_messages
         where author_id = me and created_at > now() - interval '1 hour') >= 20 then
      raise exception 'TOO_MANY_MESSAGES';
    end if;
    insert into public.support_messages (ticket_id, author_id, author_role, body)
    values (t.id, me, 'customer', msg) returning id into m_id;
    update public.support_tickets
       set status = 'open', last_reply_by = 'customer', last_reply_at = now(), closed_at = null, updated_at = now()
     where id = t.id;
  elsif private.is_support_staff() then
    insert into public.support_messages (ticket_id, author_id, author_role, body)
    values (t.id, me, 'staff', msg) returning id into m_id;
    update public.support_tickets
       set status = 'answered', last_reply_by = 'staff', last_reply_at = now(), closed_at = null,
           assigned_to = coalesce(assigned_to, me), updated_at = now()
     where id = t.id;
    perform private.notify(t.user_id, 'support_reply', '🛟 Merkeb Support replied',
      'Ticket ' || t.ticket_number || ': ' || t.subject, '/help/tickets/' || t.id);
  else
    raise exception 'TICKET_NOT_FOUND';   -- don't reveal that it exists
  end if;

  return m_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Staff-only internal note (the customer never sees it)
-- ---------------------------------------------------------------------
create function public.add_support_note(target_ticket uuid, note_text text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  msg  text := btrim(coalesce(note_text, ''));
  m_id uuid;
begin
  if not private.is_support_staff() then raise exception 'NOT_ALLOWED'; end if;
  if char_length(msg) not between 1 and 4000 then raise exception 'INVALID_MESSAGE'; end if;
  if not exists (select 1 from public.support_tickets where id = target_ticket) then raise exception 'TICKET_NOT_FOUND'; end if;
  insert into public.support_messages (ticket_id, author_id, author_role, body, is_internal)
  values (target_ticket, auth.uid(), 'staff', msg, true) returning id into m_id;
  update public.support_tickets set updated_at = now() where id = target_ticket;
  return m_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Change status. Customers may only close their own ticket.
-- Staff may set open / answered / closed.
-- ---------------------------------------------------------------------
create function public.set_support_ticket_status(target_ticket uuid, new_status text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  t  public.support_tickets%rowtype;
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  if new_status not in ('open', 'answered', 'closed') then raise exception 'INVALID_STATUS'; end if;

  select * into t from public.support_tickets where id = target_ticket for update;
  if not found then raise exception 'TICKET_NOT_FOUND'; end if;

  if private.is_support_staff() then
    null;
  elsif t.user_id = me then
    if new_status <> 'closed' then raise exception 'NOT_ALLOWED'; end if;
  else
    raise exception 'TICKET_NOT_FOUND';
  end if;

  if t.status = new_status then return new_status; end if;

  update public.support_tickets
     set status = new_status,
         closed_at = case when new_status = 'closed' then now() else null end,
         updated_at = now()
   where id = t.id;

  if new_status = 'closed' and t.user_id <> me then
    perform private.notify(t.user_id, 'support_closed', '✔️ Your support ticket was closed',
      'Ticket ' || t.ticket_number || ': ' || t.subject || '. Reply within 30 days to reopen it.', '/help/tickets/' || t.id);
  end if;
  return new_status;
end;
$$;

-- ---------------------------------------------------------------------
-- Staff: take a ticket ("Assign to me") or release it
-- ---------------------------------------------------------------------
create function public.assign_support_ticket(target_ticket uuid, take boolean default true)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_support_staff() then raise exception 'NOT_ALLOWED'; end if;
  update public.support_tickets
     set assigned_to = case when take then auth.uid() else null end, updated_at = now()
   where id = target_ticket;
  if not found then raise exception 'TICKET_NOT_FOUND'; end if;
end;
$$;

-- Lets the app know whether to show the staff "Support queue" link
create function public.is_support_staff()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$ select private.is_support_staff(); $$;

revoke all on function public.create_support_ticket(text, text, text, uuid) from public, anon;
revoke all on function public.reply_support_ticket(uuid, text) from public, anon;
revoke all on function public.add_support_note(uuid, text) from public, anon;
revoke all on function public.set_support_ticket_status(uuid, text) from public, anon;
revoke all on function public.assign_support_ticket(uuid, boolean) from public, anon;
revoke all on function public.is_support_staff() from public, anon;
grant execute on function public.create_support_ticket(text, text, text, uuid) to authenticated;
grant execute on function public.reply_support_ticket(uuid, text) to authenticated;
grant execute on function public.add_support_note(uuid, text) to authenticated;
grant execute on function public.set_support_ticket_status(uuid, text) to authenticated;
grant execute on function public.assign_support_ticket(uuid, boolean) to authenticated;
grant execute on function public.is_support_staff() to authenticated;
