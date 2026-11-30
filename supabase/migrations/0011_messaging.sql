-- =====================================================================
-- MERKEB — Migration 0011: buyer ↔ seller messaging, blocking, reports
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0010.
--
-- • One conversation per (buyer, store). Messages can point to a listing
--   or a seller order so the seller knows what it's about.
-- • Only the buyer and the store owner can read a conversation.
-- • All writes go through functions (checks, anti-spam, blocking).
-- =====================================================================

create type public.report_reason as enum ('spam', 'scam', 'abuse', 'prohibited_item', 'other');
create type public.report_status as enum ('open', 'reviewed', 'dismissed');

create table public.conversations (
  id                   uuid primary key default gen_random_uuid(),
  buyer_id             uuid not null references auth.users (id) on delete cascade,
  store_id             uuid not null references public.stores (id) on delete cascade,
  buyer_name           text not null,                    -- snapshot shown to the seller
  last_message_at      timestamptz,
  last_sender_role     text check (last_sender_role in ('buyer', 'seller')),
  last_message_preview text,
  buyer_last_read_at   timestamptz not null default now(),
  seller_last_read_at  timestamptz not null default now(),
  blocked_by           text check (blocked_by in ('buyer', 'seller')),
  blocked_at           timestamptz,
  created_at           timestamptz not null default now(),
  unique (buyer_id, store_id)
);
create index conversations_buyer_idx on public.conversations (buyer_id, last_message_at desc);
create index conversations_store_idx on public.conversations (store_id, last_message_at desc);

create table public.messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  sender_id        uuid not null references auth.users (id) on delete cascade,
  sender_role      text not null check (sender_role in ('buyer', 'seller')),
  body             text not null check (char_length(body) between 1 and 2000),
  listing_id       uuid references public.listings (id) on delete set null,
  seller_order_id  uuid references public.seller_orders (id) on delete set null,
  created_at       timestamptz not null default now()
);
create index messages_conversation_idx on public.messages (conversation_id, created_at);
create index messages_sender_recent_idx on public.messages (sender_id, created_at desc);

create table public.message_reports (
  id               uuid primary key default gen_random_uuid(),
  reporter_id      uuid not null references auth.users (id) on delete cascade,
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  message_id       uuid references public.messages (id) on delete set null,
  reason           public.report_reason not null,
  details          text check (char_length(details) <= 1000),
  status           public.report_status not null default 'open',
  created_at       timestamptz not null default now()
);
create index message_reports_status_idx on public.message_reports (status, created_at);

-- ---------------------------------------------------------------------
-- Helper: my role in a conversation ('buyer', 'seller' or null)
-- ---------------------------------------------------------------------
create function private.conversation_role(check_conversation uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when c.buyer_id = (select auth.uid()) then 'buyer'
           when private.owns_store(c.store_id) then 'seller'
         end
    from public.conversations c
   where c.id = check_conversation;
$$;

-- ---------------------------------------------------------------------
-- Start (or reopen) a conversation with a store, as the buyer
-- ---------------------------------------------------------------------
create function public.start_conversation(target_store uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me        uuid := auth.uid();
  conv_id   uuid;
  my_name   text;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.stores where id = target_store and status = 'active') then
    raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if private.owns_store(target_store) then
    raise exception 'OWN_STORE' using errcode = 'check_violation';
  end if;

  select id into conv_id from public.conversations where buyer_id = me and store_id = target_store;
  if conv_id is not null then return conv_id; end if;

  select coalesce(nullif(trim(display_name), ''), 'Merkeb buyer') into my_name from public.profiles where id = me;
  insert into public.conversations (buyer_id, store_id, buyer_name)
  values (me, target_store, left(coalesce(my_name, 'Merkeb buyer'), 80))
  on conflict (buyer_id, store_id) do nothing
  returning id into conv_id;
  if conv_id is null then
    select id into conv_id from public.conversations where buyer_id = me and store_id = target_store;
  end if;
  return conv_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Seller opens a conversation with a buyer — ONLY for a buyer who
-- ordered from their store (no messaging random people).
-- ---------------------------------------------------------------------
create function public.seller_start_conversation(target_order uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  so       record;
  conv_id  uuid;
begin
  select s.store_id, o.buyer_id, s.contact_name
    into so
    from public.seller_orders s join public.orders o on o.id = s.order_id
   where s.id = target_order;
  if not found or not private.owns_store(so.store_id) then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'no_data_found';
  end if;

  insert into public.conversations (buyer_id, store_id, buyer_name)
  values (so.buyer_id, so.store_id, left(so.contact_name, 80))
  on conflict (buyer_id, store_id) do nothing
  returning id into conv_id;
  if conv_id is null then
    select id into conv_id from public.conversations where buyer_id = so.buyer_id and store_id = so.store_id;
  end if;
  return conv_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Send a message (buyer or seller of the conversation)
-- ---------------------------------------------------------------------
create function public.send_message(
  target_conversation uuid,
  message_text        text,
  about_listing       uuid default null,
  about_order         uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me     uuid := auth.uid();
  role   text;
  conv   record;
  msg_id uuid;
begin
  role := private.conversation_role(target_conversation);
  if role is null then raise exception 'CONVERSATION_NOT_FOUND' using errcode = 'no_data_found'; end if;

  select * into conv from public.conversations where id = target_conversation for update;
  if conv.blocked_by is not null then
    raise exception 'BLOCKED' using errcode = 'check_violation';
  end if;

  message_text := trim(message_text);
  if message_text is null or char_length(message_text) not between 1 and 2000 then
    raise exception 'INVALID_MESSAGE' using errcode = 'check_violation';
  end if;

  -- Anti-spam: at most 20 messages per minute per person
  if (select count(*) from public.messages where sender_id = me and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'TOO_MANY_MESSAGES' using errcode = 'check_violation';
  end if;

  -- Context must belong to this conversation's store / buyer
  if about_listing is not null and not exists (
       select 1 from public.listings where id = about_listing and store_id = conv.store_id) then
    about_listing := null;
  end if;
  if about_order is not null and not exists (
       select 1 from public.seller_orders so join public.orders o on o.id = so.order_id
        where so.id = about_order and so.store_id = conv.store_id and o.buyer_id = conv.buyer_id) then
    about_order := null;
  end if;

  insert into public.messages (conversation_id, sender_id, sender_role, body, listing_id, seller_order_id)
  values (conv.id, me, role, message_text, about_listing, about_order)
  returning id into msg_id;

  update public.conversations
     set last_message_at = now(),
         last_sender_role = role,
         last_message_preview = left(message_text, 120),
         buyer_last_read_at  = case when role = 'buyer'  then now() else buyer_last_read_at end,
         seller_last_read_at = case when role = 'seller' then now() else seller_last_read_at end
   where id = conv.id;

  return msg_id;
end;
$$;

create function public.mark_conversation_read(target_conversation uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  role text := private.conversation_role(target_conversation);
begin
  if role = 'buyer' then
    update public.conversations set buyer_last_read_at = now() where id = target_conversation;
  elsif role = 'seller' then
    update public.conversations set seller_last_read_at = now() where id = target_conversation;
  end if;
end;
$$;

-- Block / unblock. Only the side that blocked can unblock.
create function public.set_conversation_blocked(target_conversation uuid, should_block boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  role text := private.conversation_role(target_conversation);
  conv record;
begin
  if role is null then raise exception 'CONVERSATION_NOT_FOUND' using errcode = 'no_data_found'; end if;
  select * into conv from public.conversations where id = target_conversation for update;
  if should_block then
    if conv.blocked_by is null then
      update public.conversations set blocked_by = role, blocked_at = now() where id = conv.id;
    end if;
  else
    if conv.blocked_by is distinct from role then
      raise exception 'ONLY_BLOCKER_CAN_UNBLOCK' using errcode = 'check_violation';
    end if;
    update public.conversations set blocked_by = null, blocked_at = null where id = conv.id;
  end if;
end;
$$;

create function public.report_conversation(
  target_conversation uuid,
  report_reason_text  text,
  report_details      text default null,
  target_message      uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  report_id uuid;
begin
  if private.conversation_role(target_conversation) is null then
    raise exception 'CONVERSATION_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if report_reason_text not in ('spam', 'scam', 'abuse', 'prohibited_item', 'other') then
    raise exception 'INVALID_REASON' using errcode = 'check_violation';
  end if;
  if target_message is not null and not exists (
       select 1 from public.messages where id = target_message and conversation_id = target_conversation) then
    target_message := null;
  end if;
  -- Max 10 reports per day per person (prevents report flooding)
  if (select count(*) from public.message_reports where reporter_id = auth.uid() and created_at > now() - interval '1 day') >= 10 then
    raise exception 'TOO_MANY_REPORTS' using errcode = 'check_violation';
  end if;
  insert into public.message_reports (reporter_id, conversation_id, message_id, reason, details)
  values (auth.uid(), target_conversation, target_message, report_reason_text::public.report_reason,
          left(nullif(trim(report_details), ''), 1000))
  returning id into report_id;
  return report_id;
end;
$$;

-- Number of conversations with messages I haven't read (for the header badge)
create function public.unread_conversation_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
    from public.conversations c
   where c.last_message_at is not null
     and (
       (c.buyer_id = (select auth.uid()) and c.last_sender_role = 'seller' and c.last_message_at > c.buyer_last_read_at)
       or (private.owns_store(c.store_id) and c.last_sender_role = 'buyer' and c.last_message_at > c.seller_last_read_at)
     );
$$;

-- ---------------------------------------------------------------------
-- RLS (read-only; writes only through the functions above)
-- ---------------------------------------------------------------------
alter table public.conversations   enable row level security;
alter table public.messages        enable row level security;
alter table public.message_reports enable row level security;

create policy "Participants view their conversations"
  on public.conversations for select to authenticated
  using (buyer_id = (select auth.uid()) or private.owns_store(store_id));

create policy "Participants view messages"
  on public.messages for select to authenticated
  using (private.conversation_role(conversation_id) is not null);

create policy "Reporters view their own reports"
  on public.message_reports for select to authenticated
  using (reporter_id = (select auth.uid()) or private.has_role('admin') or private.has_role('moderator'));

revoke all on public.conversations, public.messages, public.message_reports from anon, authenticated;
grant select on public.conversations, public.messages, public.message_reports to authenticated;

revoke all on function public.start_conversation(uuid) from public, anon;
revoke all on function public.seller_start_conversation(uuid) from public, anon;
grant execute on function public.seller_start_conversation(uuid) to authenticated;
revoke all on function public.send_message(uuid, text, uuid, uuid) from public, anon;
revoke all on function public.mark_conversation_read(uuid) from public, anon;
revoke all on function public.set_conversation_blocked(uuid, boolean) from public, anon;
revoke all on function public.report_conversation(uuid, text, text, uuid) from public, anon;
revoke all on function public.unread_conversation_count() from public, anon;
grant execute on function public.start_conversation(uuid) to authenticated;
grant execute on function public.send_message(uuid, text, uuid, uuid) to authenticated;
grant execute on function public.mark_conversation_read(uuid) to authenticated;
grant execute on function public.set_conversation_blocked(uuid, boolean) to authenticated;
grant execute on function public.report_conversation(uuid, text, text, uuid) to authenticated;
grant execute on function public.unread_conversation_count() to authenticated;
revoke all on function private.conversation_role(uuid) from public, anon;
grant execute on function private.conversation_role(uuid) to authenticated;
