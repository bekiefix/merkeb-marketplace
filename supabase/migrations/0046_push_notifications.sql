-- =====================================================================
-- MARZENEB — Migration 0046: phone push notifications (Web Push)
-- Run once in Supabase → SQL Editor, after 0045. Safe on a live database:
-- it only ADDS two tables, two triggers and six functions. Nothing existing
-- is changed or deleted.
--
-- How it works:
--  • A person presses "Turn on phone notifications". Their browser/app gives
--    us a push address (endpoint + two public keys). We save it here.
--  • Every new notification (orders, payments, reviews, support, …) and
--    every new chat message for a person with a saved push address is put
--    in a small queue (private.push_outbox).
--  • Once a minute the Cloudflare Worker takes the queue — only with the
--    SERVER SECRET (the same one as online payments, migration 0029) — and
--    sends the push messages itself. Free: no paid push service.
--  • Push addresses that the phone no longer accepts are removed by the Worker.
--
-- Nobody can read anyone else's push address. Signed-in people see only
-- their own, and can only add or remove them through the functions below.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Saved push addresses (one per phone/browser)
-- ---------------------------------------------------------------------
create table public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  endpoint     text not null unique check (endpoint ~ '^https://[^\s]+$' and char_length(endpoint) <= 1000),
  p256dh       text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),  -- the phone's public key (base64url)
  auth         text not null check (auth ~ '^[A-Za-z0-9_-]{16,32}$'),     -- the phone's secret (base64url)
  created_at   timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy "People see their own push addresses" on public.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.push_subscriptions from anon, authenticated;
grant select on public.push_subscriptions to authenticated;

-- Save (or move) a push address for the signed-in person. At most 10 per person.
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  if p_endpoint is null or p_endpoint !~ '^https://[^\s]+$' or char_length(p_endpoint) > 1000
     or p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_-]{80,100}$'
     or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{16,32}$' then
    raise exception 'INVALID_SUBSCRIPTION';
  end if;
  -- the same phone may have belonged to someone who signed out: it is now yours
  delete from public.push_subscriptions where endpoint = p_endpoint;
  -- keep the 9 newest, so with this one there are at most 10
  delete from public.push_subscriptions
   where user_id = me
     and id not in (select s.id from public.push_subscriptions s where s.user_id = me order by s.created_at desc limit 9);
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (me, p_endpoint, p_p256dh, p_auth);
end;
$$;

-- Remove one of your own push addresses ("Turn off" or signing out)
create function public.delete_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = me;
end;
$$;

revoke all on function public.save_push_subscription(text, text, text) from public, anon;
revoke all on function public.delete_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;

-- ---------------------------------------------------------------------
-- 2. The queue: new notifications and new chat messages waiting to be pushed
-- ---------------------------------------------------------------------
create table private.push_outbox (
  id              uuid primary key default gen_random_uuid(),
  notification_id uuid unique references public.notifications (id) on delete cascade,
  message_id      uuid unique references public.messages (id) on delete cascade,
  recipient_id    uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete cascade,
  created_at      timestamptz not null default now(),
  check ((notification_id is null) <> (message_id is null))
);
create index push_outbox_created_idx on private.push_outbox (created_at);
alter table private.push_outbox enable row level security;   -- no policies: functions only
revoke all on private.push_outbox from public, anon, authenticated;

create function private.queue_notification_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.push_subscriptions s where s.user_id = new.user_id) then
    insert into private.push_outbox (notification_id, recipient_id) values (new.id, new.user_id) on conflict do nothing;
  end if;
  return new;
end;
$$;

-- Chat messages: push to the other person, at most one waiting push per
-- conversation (several quick messages = one phone notification).
create function private.queue_message_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare c record; target uuid;
begin
  select cv.buyer_id, cv.blocked_by, st.owner_id into c
    from public.conversations cv join public.stores st on st.id = cv.store_id
   where cv.id = new.conversation_id;
  if not found or c.blocked_by is not null then return new; end if;
  target := case when new.sender_role = 'buyer' then c.owner_id else c.buyer_id end;
  if target is null or target = new.sender_id then return new; end if;
  if exists (select 1 from public.push_subscriptions s where s.user_id = target)
     and not exists (select 1 from private.push_outbox o where o.conversation_id = new.conversation_id and o.recipient_id = target) then
    insert into private.push_outbox (message_id, recipient_id, conversation_id) values (new.id, target, new.conversation_id);
  end if;
  return new;
end;
$$;
revoke all on function private.queue_notification_push() from public, anon, authenticated;
revoke all on function private.queue_message_push() from public, anon, authenticated;

create trigger notifications_queue_push
  after insert on public.notifications
  for each row execute function private.queue_notification_push();
create trigger messages_queue_push
  after insert on public.messages
  for each row execute function private.queue_message_push();

-- ---------------------------------------------------------------------
-- 3. For the Worker only (needs the server secret)
-- ---------------------------------------------------------------------
-- Takes up to max_rows waiting items OUT of the queue and returns one row
-- per (item, phone). Items older than a day, notifications already read and
-- messages already read in the chat are dropped without sending.
-- For chat messages: kind = 'message_new', title = the sender's name.
create function public.server_take_push_batch(server_secret text, max_rows integer default 50)
returns table (
  notification_id uuid, kind text, title text, body text, link text, language text,
  endpoint text, p256dh text, auth text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(server_secret);
  return query
  with taken as (
    delete from private.push_outbox o
     where o.id in (
       select q.id from private.push_outbox q
        order by q.created_at
        limit greatest(1, least(coalesce(max_rows, 50), 200))
        for update skip locked)
    returning o.notification_id, o.message_id, o.recipient_id
  ),
  items as (
    select n.id as item_id, n.kind, n.title, n.body, n.link, n.user_id as recipient
      from taken t join public.notifications n on n.id = t.notification_id
     where n.created_at > now() - interval '1 day' and n.read_at is null
    union all
    select m.id, 'message_new'::text,
           case when m.sender_role = 'buyer' then cv.buyer_name else st.name end,
           left(m.body, 140), '/messages/' || cv.id::text, t.recipient_id
      from taken t
      join public.messages m on m.id = t.message_id
      join public.conversations cv on cv.id = m.conversation_id
      join public.stores st on st.id = cv.store_id
     where m.created_at > now() - interval '1 day'
       and m.created_at > case when t.recipient_id = cv.buyer_id then cv.buyer_last_read_at else cv.seller_last_read_at end
  )
  select i.item_id, i.kind, i.title, i.body, i.link, coalesce(p.preferred_language, 'en')::text,
         s.endpoint, s.p256dh, s.auth
    from items i
    join public.push_subscriptions s on s.user_id = i.recipient
    left join public.profiles p on p.id = i.recipient;
end;
$$;

-- Removes push addresses that the phone's push service said no longer exist
create function public.server_drop_push_subscriptions(server_secret text, endpoints text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare removed integer;
begin
  perform private.check_server_secret(server_secret);
  delete from public.push_subscriptions where endpoint = any (coalesce(endpoints, '{}'));
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.server_take_push_batch(text, integer) from public;
revoke all on function public.server_drop_push_subscriptions(text, text[]) from public;
grant execute on function public.server_take_push_batch(text, integer) to anon, authenticated;
grant execute on function public.server_drop_push_subscriptions(text, text[]) to anon, authenticated;
