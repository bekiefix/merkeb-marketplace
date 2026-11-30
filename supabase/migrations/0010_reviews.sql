-- =====================================================================
-- MERKEB — Migration 0010: reviews and ratings
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0009.
--
-- • Only VERIFIED buyers review: the item must be in one of their
--   seller orders with status 'completed' (buyer confirmed receipt).
-- • One review per purchased item (order_items row); editable.
-- • Sellers reply once per review (editable); never edit the review.
-- • listings/stores keep review_count + rating_sum (whole numbers),
--   so average = rating_sum / review_count, with no float storage.
-- • status 'hidden' lets moderators hide abusive reviews (Phase 9).
-- =====================================================================

create type public.review_status as enum ('published', 'hidden');

create table public.reviews (
  id                 uuid primary key default gen_random_uuid(),
  order_item_id      uuid not null unique references public.order_items (id) on delete cascade,
  listing_id         uuid references public.listings (id) on delete set null,
  store_id           uuid not null references public.stores (id) on delete cascade,
  buyer_id           uuid not null references auth.users (id) on delete cascade,
  reviewer_name      text not null,                      -- e.g. "Abebe K."
  rating             smallint not null check (rating between 1 and 5),
  comment            text check (char_length(comment) <= 1000),
  seller_reply       text check (char_length(seller_reply) <= 1000),
  seller_replied_at  timestamptz,
  status             public.review_status not null default 'published',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index reviews_listing_idx on public.reviews (listing_id, created_at desc) where status = 'published';
create index reviews_store_idx   on public.reviews (store_id, created_at desc);

create trigger reviews_set_updated_at before update on public.reviews
  for each row execute function private.set_updated_at();

-- Rating totals (whole numbers)
alter table public.listings
  add column review_count integer not null default 0 check (review_count >= 0),
  add column rating_sum   integer not null default 0 check (rating_sum >= 0);
alter table public.stores
  add column review_count integer not null default 0 check (review_count >= 0),
  add column rating_sum   integer not null default 0 check (rating_sum >= 0);

-- Keep totals in sync: only PUBLISHED reviews count.
create function private.sync_review_totals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_counts boolean := tg_op in ('UPDATE', 'DELETE') and old.status = 'published';
  new_counts boolean := tg_op in ('INSERT', 'UPDATE') and new.status = 'published';
begin
  if old_counts then
    update public.listings set review_count = review_count - 1, rating_sum = rating_sum - old.rating where id = old.listing_id;
    update public.stores   set review_count = review_count - 1, rating_sum = rating_sum - old.rating where id = old.store_id;
  end if;
  if new_counts then
    update public.listings set review_count = review_count + 1, rating_sum = rating_sum + new.rating where id = new.listing_id;
    update public.stores   set review_count = review_count + 1, rating_sum = rating_sum + new.rating where id = new.store_id;
  end if;
  return null;
end;
$$;

create trigger reviews_sync_totals
  after insert or update of rating, status or delete on public.reviews
  for each row execute function private.sync_review_totals();

-- ---------------------------------------------------------------------
-- BUYER: write or edit a review for one purchased item
-- ---------------------------------------------------------------------
create function public.submit_review(target_item uuid, stars smallint, review_text text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  item       record;
  short_name text;
  review_id  uuid;
begin
  select oi.id, oi.listing_id, so.store_id, so.status as so_status, o.buyer_id
    into item
    from public.order_items oi
    join public.seller_orders so on so.id = oi.seller_order_id
    join public.orders o on o.id = oi.order_id
   where oi.id = target_item;

  if not found or item.buyer_id is distinct from auth.uid() then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  if item.so_status <> 'completed' then
    raise exception 'NOT_COMPLETED' using errcode = 'check_violation';
  end if;
  if stars is null or stars not between 1 and 5 then
    raise exception 'INVALID_RATING' using errcode = 'check_violation';
  end if;
  review_text := nullif(trim(review_text), '');
  if char_length(coalesce(review_text, '')) > 1000 then
    raise exception 'COMMENT_TOO_LONG' using errcode = 'check_violation';
  end if;

  -- "Abebe Kebede" → "Abebe K."  (never the full name, email or phone)
  select case
           when p.display_name is null or trim(p.display_name) = '' then 'Merkeb buyer'
           when position(' ' in trim(p.display_name)) = 0 then left(trim(p.display_name), 40)
           else left(split_part(trim(p.display_name), ' ', 1), 30) || ' '
                || upper(left(split_part(trim(p.display_name), ' ', 2), 1)) || '.'
         end
    into short_name
    from public.profiles p where p.id = auth.uid();

  insert into public.reviews (order_item_id, listing_id, store_id, buyer_id, reviewer_name, rating, comment)
  values (item.id, item.listing_id, item.store_id, auth.uid(), coalesce(short_name, 'Merkeb buyer'), stars, review_text)
  on conflict (order_item_id) do update
     set rating = excluded.rating,
         comment = excluded.comment,
         reviewer_name = excluded.reviewer_name
   where public.reviews.buyer_id = auth.uid()
  returning id into review_id;

  return review_id;
end;
$$;

-- ---------------------------------------------------------------------
-- SELLER: reply to a review of their store
-- ---------------------------------------------------------------------
create function public.reply_to_review(target_review uuid, reply_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  select * into r from public.reviews where id = target_review;
  if not found or not private.owns_store(r.store_id) then
    raise exception 'REVIEW_NOT_FOUND' using errcode = 'no_data_found';
  end if;
  reply_text := nullif(trim(reply_text), '');
  if char_length(coalesce(reply_text, '')) > 1000 then
    raise exception 'REPLY_TOO_LONG' using errcode = 'check_violation';
  end if;
  update public.reviews
     set seller_reply = reply_text,
         seller_replied_at = case when reply_text is null then null else now() end
   where id = r.id;
end;
$$;

-- ---------------------------------------------------------------------
-- RLS: published reviews are public; buyers and sellers also see their own
-- ---------------------------------------------------------------------
alter table public.reviews enable row level security;

create policy "Anyone can read published reviews"
  on public.reviews for select
  to anon, authenticated
  using (status = 'published');

create policy "Buyers see their own reviews"
  on public.reviews for select
  to authenticated
  using (buyer_id = (select auth.uid()));

create policy "Sellers see reviews of their store"
  on public.reviews for select
  to authenticated
  using (private.owns_store(store_id));

revoke all on public.reviews from anon, authenticated;
-- buyer_id is NOT exposed publicly: only these columns can be read
grant select (id, order_item_id, listing_id, store_id, reviewer_name, rating, comment,
              seller_reply, seller_replied_at, status, created_at, updated_at)
  on public.reviews to anon, authenticated;

revoke all on function public.submit_review(uuid, smallint, text) from public, anon;
revoke all on function public.reply_to_review(uuid, text) from public, anon;
grant execute on function public.submit_review(uuid, smallint, text) to authenticated;
grant execute on function public.reply_to_review(uuid, text) to authenticated;
revoke all on function private.sync_review_totals() from public, anon, authenticated;
