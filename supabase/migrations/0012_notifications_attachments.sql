-- =====================================================================
-- MERKEB — Migration 0012: notifications + photo attachments in messages
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0011.
-- =====================================================================

-- =====================================================================
-- PART A — NOTIFICATIONS (created automatically by the database)
-- =====================================================================
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  kind        text not null,
  title       text not null,
  body        text,
  link        text check (link like '/%'),          -- always a link inside Merkeb
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;

create function private.notify(target_user uuid, kind text, title text, body text, link text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, kind, title, body, link)
  values (target_user, kind, left(title, 140), left(body, 300), link);
$$;

-- Order status changes → notify buyer or seller
create function private.notify_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer   uuid;
  seller  uuid;
  store   text;
begin
  if new.status is not distinct from old.status then return null; end if;
  select o.buyer_id into buyer from public.orders o where o.id = new.order_id;
  select s.owner_id, s.name into seller, store from public.stores s where s.id = new.store_id;

  if new.status in ('paid', 'delivered') and old.status = 'awaiting_payment' then
    -- (digital-only orders jump from awaiting_payment straight to delivered)
    perform private.notify(seller, 'order_new', '🛒 New order ' || new.order_number,
      'A buyer paid for an order. Open it to prepare the items.', '/seller/orders/' || new.id);
  end if;

  if new.status = 'delivered' and old.status = 'awaiting_payment' then
    perform private.notify(buyer, 'order_download', '💾 Your download is ready',
      'Order ' || new.order_number || ' from ' || store || ' is ready to download.', '/orders/' || new.order_id);
  elsif new.status = 'shipped' then
    perform private.notify(buyer, 'order_shipped', '🚚 Your order is on its way',
      store || ' shipped order ' || new.order_number || coalesce(': ' || new.tracking_note, '.'), '/orders/' || new.order_id);
  elsif new.status = 'delivered' then
    perform private.notify(buyer, 'order_delivered', '📦 Order delivered',
      store || ' marked order ' || new.order_number || ' as delivered. Please confirm you received it.', '/orders/' || new.order_id);
  elsif new.status = 'completed' then
    perform private.notify(seller, 'order_completed', '✅ Buyer confirmed receipt',
      'Order ' || new.order_number || ' is completed.', '/seller/orders/' || new.id);
  end if;
  return null;
end;
$$;

create trigger seller_orders_notify
  after update of status on public.seller_orders
  for each row execute function private.notify_order_status();

-- Reviews → notify seller (new review) and buyer (seller replied)
create function private.notify_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  seller uuid;
  item   text;
begin
  select owner_id into seller from public.stores where id = new.store_id;
  select title into item from public.listings where id = new.listing_id;

  if tg_op = 'INSERT' then
    perform private.notify(seller, 'review_new', '⭐ New ' || new.rating || '-star review',
      new.reviewer_name || ' reviewed “' || coalesce(item, 'an item') || '”.', '/seller/reviews');
  elsif new.seller_reply is not null and new.seller_reply is distinct from old.seller_reply then
    perform private.notify(new.buyer_id, 'review_reply', '💬 The seller replied to your review',
      coalesce(item, 'Your review') || ': “' || left(new.seller_reply, 80) || '”',
      '/orders');
  end if;
  return null;
end;
$$;

create trigger reviews_notify
  after insert or update of seller_reply on public.reviews
  for each row execute function private.notify_review();

-- Mark as read: one notification, or all of mine
create function public.mark_notifications_read(target_notification uuid default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.notifications
     set read_at = now()
   where user_id = (select auth.uid())
     and read_at is null
     and (target_notification is null or id = target_notification);
$$;

alter table public.notifications enable row level security;
create policy "Users see their own notifications"
  on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
revoke all on function public.mark_notifications_read(uuid) from public, anon;
grant execute on function public.mark_notifications_read(uuid) to authenticated;
revoke all on function private.notify(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function private.notify_order_status() from public, anon, authenticated;
revoke all on function private.notify_review() from public, anon, authenticated;

-- =====================================================================
-- PART B — PHOTO ATTACHMENTS IN MESSAGES (private)
-- Files: message-attachments/{conversation_id}/{uuid}.webp
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('message-attachments', 'message-attachments', false, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

alter table public.messages add column attachment_path text;
-- A message needs text OR a photo (or both)
alter table public.messages drop constraint messages_body_check;
alter table public.messages add constraint messages_body_check
  check (char_length(body) <= 2000 and (char_length(body) >= 1 or attachment_path is not null));

-- Is the current user part of the conversation named by this folder?
create function private.in_conversation_folder(folder text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select folder ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and private.conversation_role(folder::uuid) is not null;
$$;

create policy "Participants upload message photos"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'message-attachments' and private.in_conversation_folder((storage.foldername(name))[1]));

create policy "Participants view message photos"
  on storage.objects for select to authenticated
  using (bucket_id = 'message-attachments' and private.in_conversation_folder((storage.foldername(name))[1]));
-- (no delete policy: photos stay as evidence for disputes)

-- Replace send_message with a version that accepts an optional photo
drop function public.send_message(uuid, text, uuid, uuid);

create function public.send_message(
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
begin
  role := private.conversation_role(target_conversation);
  if role is null then raise exception 'CONVERSATION_NOT_FOUND' using errcode = 'no_data_found'; end if;

  select * into conv from public.conversations where id = target_conversation for update;
  if conv.blocked_by is not null then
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
  if char_length(message_text) > 2000 or (message_text = '' and attachment is null) then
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

revoke all on function public.send_message(uuid, text, uuid, uuid, text) from public, anon;
grant execute on function public.send_message(uuid, text, uuid, uuid, text) to authenticated;
revoke all on function private.in_conversation_folder(text) from public, anon;
grant execute on function private.in_conversation_folder(text) to authenticated;
