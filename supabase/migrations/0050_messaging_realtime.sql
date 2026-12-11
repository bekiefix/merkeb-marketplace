-- =====================================================================
-- MARZENEB — Migration 0050: live messages (Supabase Realtime) and
-- person-level blocking in messages.
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0049.
--
-- • When a message is sent, or a chat is read or blocked, the database
--   sends a tiny signal on each participant's PRIVATE channel
--   "inbox:<their user id>". The signal holds only ids (never the text);
--   the app then reads the message through the normal row-level security.
--   One channel per signed-in person, no matter how many chats they have.
-- • Only the owner of the id can join "inbox:<id>" (policy on
--   realtime.messages). Nobody can send on these channels except the
--   database itself.
-- • If either person blocked the other (Account → Blocked people, from the
--   social feed), they can't start a chat or send messages to each other.
-- • Nothing else changes: same tables, same functions for the website.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Send a signal to one person's inbox channel. Never fails the caller:
--    if Realtime is missing (tests, local copies) or busy, the message is
--    still saved and the app finds it on its next refresh.
-- ---------------------------------------------------------------------
create function private.inbox_signal(target_user uuid, signal text, body jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if target_user is null or to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then
    return;
  end if;
  begin
    execute 'select realtime.send($1, $2, $3, true)'
      using body, signal, 'inbox:' || target_user::text;
  exception when others then
    raise warning 'inbox signal not sent: %', sqlerrm;
  end;
end;
$$;
revoke all on function private.inbox_signal(uuid, text, jsonb) from public, anon, authenticated;

-- The two people of a conversation: the buyer and the store's owner
create function private.conversation_people(check_conversation uuid)
returns table (buyer uuid, seller uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select c.buyer_id, s.owner_id
    from public.conversations c join public.stores s on s.id = c.store_id
   where c.id = check_conversation;
$$;
revoke all on function private.conversation_people(uuid) from public, anon, authenticated;

-- New message → both people (the sender's other phones update too)
create function private.signal_new_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  p record;
  body jsonb := jsonb_build_object('conversation_id', new.conversation_id, 'message_id', new.id);
begin
  select * into p from private.conversation_people(new.conversation_id);
  perform private.inbox_signal(p.buyer, 'message', body);
  if p.seller is distinct from p.buyer then
    perform private.inbox_signal(p.seller, 'message', body);
  end if;
  return null;
end;
$$;
revoke all on function private.signal_new_message() from public, anon, authenticated;

create trigger signal_new_message
  after insert on public.messages
  for each row execute function private.signal_new_message();

-- Chat read ("Seen"), blocked or unblocked → both people
create function private.signal_conversation_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  p record;
  body jsonb := jsonb_build_object('conversation_id', new.id);
begin
  if new.buyer_last_read_at is not distinct from old.buyer_last_read_at
     and new.seller_last_read_at is not distinct from old.seller_last_read_at
     and new.blocked_by is not distinct from old.blocked_by then
    return null;
  end if;
  -- A new message already sent its own signal
  if new.last_message_at is distinct from old.last_message_at then
    return null;
  end if;
  select * into p from private.conversation_people(new.id);
  perform private.inbox_signal(p.buyer, 'conversation', body);
  if p.seller is distinct from p.buyer then
    perform private.inbox_signal(p.seller, 'conversation', body);
  end if;
  return null;
end;
$$;
revoke all on function private.signal_conversation_change() from public, anon, authenticated;

create trigger signal_conversation_change
  after update on public.conversations
  for each row execute function private.signal_conversation_change();

-- ---------------------------------------------------------------------
-- 2. Who may LISTEN on "inbox:<id>": only that person. Nobody may send.
--    (realtime.messages exists only on Supabase; RLS is already on there.)
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute $p$
      create policy "Marzeneb: people hear only their own inbox"
        on realtime.messages for select to authenticated
        using (
          realtime.messages.extension = 'broadcast'
          and (select realtime.topic()) = 'inbox:' || (select auth.uid())::text
        )
    $p$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Person-level blocks also stop messages
-- ---------------------------------------------------------------------
create or replace function public.start_conversation(target_store uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me        uuid := auth.uid();
  conv_id   uuid;
  my_name   text;
  owner     uuid;
begin
  if me is null then raise exception 'NOT_SIGNED_IN' using errcode = 'insufficient_privilege'; end if;
  select owner_id into owner from public.stores where id = target_store and status = 'active';
  if not found then
    raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if private.owns_store(target_store) then
    raise exception 'OWN_STORE' using errcode = 'check_violation';
  end if;
  if private.blocked_between(me, owner) then
    raise exception 'BLOCKED' using errcode = 'check_violation';
  end if;

  select id into conv_id from public.conversations where buyer_id = me and store_id = target_store;
  if conv_id is not null then return conv_id; end if;

  select coalesce(nullif(trim(display_name), ''), 'Marzeneb buyer') into my_name from public.profiles where id = me;
  insert into public.conversations (buyer_id, store_id, buyer_name)
  values (me, target_store, left(coalesce(my_name, 'Marzeneb buyer'), 80))
  on conflict (buyer_id, store_id) do nothing
  returning id into conv_id;
  if conv_id is null then
    select id into conv_id from public.conversations where buyer_id = me and store_id = target_store;
  end if;
  return conv_id;
end;
$$;

create or replace function public.send_message(
  target_conversation uuid,
  message_text        text,
  about_listing       uuid default null,
  about_order         uuid default null,
  attachment          text default null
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
  people record;
begin
  role := private.conversation_role(target_conversation);
  if role is null then raise exception 'CONVERSATION_NOT_FOUND' using errcode = 'no_data_found'; end if;

  select * into conv from public.conversations where id = target_conversation for update;
  if conv.blocked_by is not null then
    raise exception 'BLOCKED' using errcode = 'check_violation';
  end if;
  select * into people from private.conversation_people(conv.id);
  if private.blocked_between(people.buyer, people.seller) then
    raise exception 'BLOCKED' using errcode = 'check_violation';
  end if;

  message_text := coalesce(trim(message_text), '');
  attachment := nullif(trim(attachment), '');

  -- The photo must be a file uploaded into THIS conversation's folder
  if attachment is not null and not (
       attachment like conv.id::text || '/%'
       and exists (select 1 from storage.objects where bucket_id = 'message-attachments' and name = attachment)) then
    raise exception 'INVALID_ATTACHMENT' using errcode = 'check_violation';
  end if;
  if char_length(message_text) > 2000 or (message_text = '' and attachment is null and about_listing is null) then
    raise exception 'INVALID_MESSAGE' using errcode = 'check_violation';
  end if;

  if (select count(*) from public.messages where sender_id = me and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'TOO_MANY_MESSAGES' using errcode = 'check_violation';
  end if;

  if about_listing is not null and not exists (
       select 1 from public.listings where id = about_listing and store_id = conv.store_id) then
    about_listing := null;
  end if;
  if about_order is not null and not exists (
       select 1 from public.seller_orders so join public.orders o on o.id = so.order_id
        where so.id = about_order and so.store_id = conv.store_id and o.buyer_id = conv.buyer_id) then
    about_order := null;
  end if;
  -- A shared product with no text: the product's own title is the text
  if message_text = '' and attachment is null then
    if about_listing is null then
      raise exception 'INVALID_MESSAGE' using errcode = 'check_violation';
    end if;
    select left(title, 2000) into message_text from public.listings where id = about_listing;
  end if;

  insert into public.messages (conversation_id, sender_id, sender_role, body, listing_id, seller_order_id, attachment_path)
  values (conv.id, me, role, message_text, about_listing, about_order, attachment)
  returning id into msg_id;

  update public.conversations
     set last_message_at = now(),
         last_sender_role = role,
         last_message_preview = case when message_text = '' then '📷 Photo' else left(message_text, 120) end,
         buyer_last_read_at  = case when role = 'buyer'  then now() else buyer_last_read_at end,
         seller_last_read_at = case when role = 'seller' then now() else seller_last_read_at end
   where id = conv.id;

  return msg_id;
end;
$$;
