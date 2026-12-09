-- =====================================================================
-- MARZENEB — Migration 0035: AI assistant (Claude by Anthropic)
-- Run once in Supabase → SQL Editor, after 0034.
--
--  • assistant_settings: on/off, model, daily limits for visitors and
--    signed-in users, a monthly spending cap, and the guide the assistant
--    answers from (admins can edit it).
--  • The website's server asks assistant_check() before each answer and
--    reports the cost with assistant_record(). Both need the server
--    secret (the same one used for online payments), so nobody can
--    change the counters from outside.
--  • Only counts are kept: no conversations are stored.
-- =====================================================================

create table public.assistant_settings (
  id                    boolean primary key default true check (id),
  enabled               boolean not null default false,
  model                 text not null default 'claude-haiku-5-5' check (model ~ '^claude-[a-z0-9-]{3,60}$'),
  visitor_daily_limit   integer not null default 10 check (visitor_daily_limit between 0 and 1000),
  user_daily_limit      integer not null default 40 check (user_daily_limit between 0 and 5000),
  monthly_budget_cents  integer not null default 2000 check (monthly_budget_cents between 0 and 10000000), -- US cents
  input_usd_per_mtok    numeric(10, 4) not null default 1 check (input_usd_per_mtok >= 0),   -- set from your Anthropic price list
  output_usd_per_mtok   numeric(10, 4) not null default 5 check (output_usd_per_mtok >= 0),
  knowledge             text not null default '' check (char_length(knowledge) <= 40000),
  updated_at            timestamptz not null default now()
);

insert into public.assistant_settings (knowledge) values ($guide$
# Marzeneb — how everything works

Marzeneb is an Ethiopian online marketplace. Many independent stores sell physical products (with delivery), digital products (instant download) and services. Prices are in Ethiopian birr (ETB).

## Accounts
- Sign up with email or Google. One account can buy, sell and deliver.
- Account page: change name, phone, language, profile photo, cover and a short "about" text (Account → Profile & store photos). Email and phone are never shown to other people.
- Languages: English, Amharic, Afaan Oromo, Arabic, French (language menu at the top).

## Finding things
- Search box at the top, or browse Physical products, Digital products and Services, then categories.
- Filters: price, city, rating, delivery. Each listing shows photos, price, the store, reviews and delivery information.
- Save items to the wishlist (heart).

## Ordering
1. Open a listing, choose the quantity, tap "Add to cart".
2. Open the cart, check items (items from several stores are fine — each store ships its own part).
3. Checkout: enter the delivery address and phone. For physical items choose delivery by the seller, store pickup, or a Marzeneb courier (when available).
4. Pay. How you pay depends on the marketplace setting:
   - Pay the seller directly: the order shows the seller's telebirr / CBE / bank account. Send the money, then tap "I have paid" and enter the transaction reference. The seller confirms.
   - Pay through Marzeneb: pay online on a secure page (Chapa: telebirr, CBE Birr, M-PESA, cards; Stripe: cards; PayPal). Marzeneb never sees your card or PIN.
5. Follow the order on the Orders page: paid → preparing → shipped → delivered → completed. You get notifications at each step.
- Unpaid orders expire after a while; you can try paying again from the order page.
- Digital products: after payment (and the seller's approval when needed) a Download button appears on the order.
- Problems: open the order and use "Report a problem" (dispute) or contact the seller by message. Help → Support tickets for anything else.

## Courier delivery
- When the seller clicks "Start preparing", nearby Marzeneb couriers see the job and one accepts it.
- You can follow the courier live on the map on your order page.
- When the courier arrives, check the order and tap "I received the order". Then pay the delivery fee: cash to the courier, transfer to the courier's account, or online (when available). You can add a tip.
- You can rate the courier afterwards.

## Becoming a seller
1. Sign in, tap "Sell on Marzeneb" and create your store (name, city, description).
2. Add pickup location and payment accounts (telebirr, CBE, bank) in the seller dashboard.
3. Add listings: title, description, price, photos (up to several), category, stock and delivery information. A live SEO score and keyword ideas help you write titles buyers find on Google.
4. Digital products are checked by Marzeneb staff before they are listed.
5. Manage orders in the seller dashboard: confirm direct payments, click "Start preparing", ship or hand over to a courier.
6. Optional: get your store verified (ID check) for a verified badge, and promote listings (sponsored) for more views.
7. See views, sales and where buyers come from in Seller → Analytics.
- When payments go through Marzeneb, a commission is taken from each sale; the exact rate is shown in the seller dashboard.

## Becoming a courier (delivery person)
1. Sign in and open "Deliver with Marzeneb" (Courier → Apply).
2. Fill in your name, phone, city, vehicle, ID number, ID photo and a face photo, and your payout account (telebirr, CBE…).
3. Marzeneb staff check your documents; ID photos are deleted after the check (only the last 4 digits are kept).
4. When approved, open the Courier page: jobs near you are listed nearest first. Accept a job, navigate to the store, tap "I received the items", then navigate to the buyer and tap "I have arrived".
5. You get the delivery fee (and tips) in cash, by transfer, or from Marzeneb when the buyer paid online.

## Invite friends (Marzeneb points)
- Account → Invite friends gives your personal link. You earn points when invited friends sign up and complete orders, and you can request a withdrawal or win prizes in competitions, following the rules shown on that page.

## Reviews and safety
- After an order is completed you can review the product and the store.
- Never share your password, PIN or one-time codes with anyone, including people claiming to be Marzeneb staff.
- Pay only through the methods shown on your order. Report suspicious listings, stores or pictures with the 🚩 report buttons.
- Marzeneb staff never ask you to pay outside the order page.

## Contact
- Help page and Support tickets (signed in). Messages to sellers from any listing or order.
$guide$);

alter table public.assistant_settings enable row level security;
create policy "Admins read assistant settings" on public.assistant_settings for select to authenticated using (private.is_admin());
revoke all on public.assistant_settings from anon, authenticated;
grant select on public.assistant_settings to authenticated;

-- Daily question counts (a visitor code that changes daily, or a user id)
create table private.assistant_daily (
  day     date not null,
  who     text not null check (char_length(who) <= 64),
  count   integer not null default 0,
  primary key (day, who)
);
alter table private.assistant_daily enable row level security;  -- no policies: only the functions below use it
revoke all on private.assistant_daily from anon, authenticated;

-- Monthly totals
create table public.assistant_usage (
  month          date primary key,
  questions      integer not null default 0,
  input_tokens   bigint not null default 0,
  output_tokens  bigint not null default 0,
  cost_microusd  bigint not null default 0
);
alter table public.assistant_usage enable row level security;
create policy "Admins read assistant usage" on public.assistant_usage for select to authenticated using (private.is_admin());
revoke all on public.assistant_usage from anon, authenticated;
grant select on public.assistant_usage to authenticated;

-- Is the assistant switched on? (anyone may know, so the chat button can hide)
create function public.assistant_enabled()
returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce((select enabled from public.assistant_settings), false) $$;

-- Before answering: may this person ask now? Counts the question if yes.
create function public.assistant_check(server_secret text, who text, signed_in boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s     public.assistant_settings;
  today date := (now() at time zone 'Africa/Addis_Ababa')::date;
  m     date := date_trunc('month', now() at time zone 'Africa/Addis_Ababa')::date;
  used  integer;
  lim   integer;
  spent bigint;
begin
  perform private.check_server_secret(server_secret);
  select * into s from public.assistant_settings;
  if not s.enabled then return jsonb_build_object('allowed', false, 'reason', 'off'); end if;
  if who is null or char_length(who) not between 8 and 64 then return jsonb_build_object('allowed', false, 'reason', 'bad'); end if;
  select coalesce(cost_microusd, 0) into spent from public.assistant_usage where month = m;
  if coalesce(spent, 0) >= s.monthly_budget_cents::bigint * 10000 then
    return jsonb_build_object('allowed', false, 'reason', 'budget');
  end if;
  lim := case when signed_in then s.user_daily_limit else s.visitor_daily_limit end;
  insert into private.assistant_daily as d (day, who, count) values (today, assistant_check.who, 1)
  on conflict on constraint assistant_daily_pkey do update set count = d.count + 1
  returning d.count into used;
  if used > lim then
    update private.assistant_daily d set count = d.count - 1 where d.day = today and d.who = assistant_check.who;
    return jsonb_build_object('allowed', false, 'reason', 'limit', 'signed_in', signed_in);
  end if;
  -- Forget old daily counts now and then
  if random() < 0.01 then delete from private.assistant_daily d where d.day < today - 2; end if;
  return jsonb_build_object('allowed', true, 'remaining', lim - used, 'model', s.model, 'knowledge', s.knowledge,
                            'input_price', s.input_usd_per_mtok, 'output_price', s.output_usd_per_mtok);
end;
$$;

-- After answering: add the tokens and cost to this month's total
create function public.assistant_record(server_secret text, input_tokens integer, output_tokens integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.assistant_settings;
  m date := date_trunc('month', now() at time zone 'Africa/Addis_Ababa')::date;
  cost bigint;
begin
  perform private.check_server_secret(server_secret);
  if input_tokens not between 0 and 2000000 or output_tokens not between 0 and 2000000 then raise exception 'INVALID_USAGE'; end if;
  select * into s from public.assistant_settings;
  cost := ceil(input_tokens * s.input_usd_per_mtok + output_tokens * s.output_usd_per_mtok)::bigint; -- micro-dollars (per token = per MTok / 1e6, × 1e6)
  insert into public.assistant_usage as u (month, questions, input_tokens, output_tokens, cost_microusd)
  values (m, 1, input_tokens, output_tokens, cost)
  on conflict (month) do update
    set questions = u.questions + 1, input_tokens = u.input_tokens + excluded.input_tokens,
        output_tokens = u.output_tokens + excluded.output_tokens, cost_microusd = u.cost_microusd + excluded.cost_microusd;
end;
$$;

create function public.admin_update_assistant(
  is_enabled boolean, new_model text, visitor_limit integer, user_limit integer, budget_cents integer,
  input_price numeric, output_price numeric, new_knowledge text, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  update public.assistant_settings
     set enabled = is_enabled, model = new_model, visitor_daily_limit = visitor_limit, user_daily_limit = user_limit,
         monthly_budget_cents = budget_cents, input_usd_per_mtok = input_price, output_usd_per_mtok = output_price,
         knowledge = coalesce(new_knowledge, ''), updated_at = now() where id;
  perform private.log_admin_action('assistant.settings', 'settings', null, 'AI assistant', why,
    jsonb_build_object('enabled', is_enabled, 'model', new_model, 'budget_cents', budget_cents));
exception when check_violation then
  raise exception 'INVALID_SETTING' using errcode = 'check_violation';
end;
$$;

revoke all on function public.assistant_enabled() from public;
grant execute on function public.assistant_enabled() to anon, authenticated;
revoke all on function public.assistant_check(text, text, boolean) from public;
grant execute on function public.assistant_check(text, text, boolean) to anon, authenticated;
revoke all on function public.assistant_record(text, integer, integer) from public;
grant execute on function public.assistant_record(text, integer, integer) to anon, authenticated;
revoke all on function public.admin_update_assistant(boolean, text, integer, integer, integer, numeric, numeric, text, text) from public, anon;
grant execute on function public.admin_update_assistant(boolean, text, integer, integer, integer, numeric, numeric, text, text) to authenticated;
