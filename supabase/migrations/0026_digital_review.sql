-- =====================================================================
-- MARZENEB — Migration 0026: review of digital products + download approval
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0025.
--
--  • A NEW digital product goes live only after an admin/moderator approves
--    it (title, description, photos and the file itself).
--  • When the seller changes the title, description or adds photos/files to
--    an APPROVED digital product, buyers keep seeing the approved version
--    until staff approve the changes.
--  • After payment the seller must approve each buyer's download.
--    (48 hours; after that the buyer can report a problem.)
--  Staff (and SQL run by the owner in the SQL Editor) are not held for review.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Review fields
-- ---------------------------------------------------------------------
alter table public.listings
  add column review_status   text not null default 'approved' check (review_status in ('approved', 'pending', 'rejected')),
  add column submitted_at    timestamptz,          -- in the staff queue since
  add column pending_changes jsonb,                -- {title, description, slug} waiting for approval
  add column review_note     text check (char_length(review_note) <= 1000),
  add column reviewed_at     timestamptz,
  add column reviewed_by     uuid references auth.users (id) on delete set null;

alter table public.listing_images add column approved boolean not null default true;
alter table public.listing_files  add column approved boolean not null default true;

-- Who skips review: staff, and the database owner (no signed-in user)
create function private.skips_review()
returns boolean language sql stable security definer set search_path = ''
as $$ select auth.uid() is null or private.is_moderator(); $$;
revoke all on function private.skips_review() from public, anon;
grant execute on function private.skips_review() to authenticated;

-- ---------------------------------------------------------------------
-- 2. Holding digital listings for review
-- ---------------------------------------------------------------------
create function private.hold_digital_listing()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.department <> 'digital' or private.skips_review() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.review_status := 'pending';
    new.pending_changes := null;
    if new.status = 'active' then               -- "Publish" → send for review
      new.status := 'draft';
      new.submitted_at := now();
    end if;
    return new;
  end if;

  -- Never approved yet: edits apply directly; publishing sends it (again) for review
  if old.review_status <> 'approved' then
    if new.status = 'active' then
      new.status := 'draft';
      new.review_status := 'pending';
      new.submitted_at := now();
      new.review_note := null;
    end if;
    return new;
  end if;

  -- Approved: title / description changes wait; the approved version stays live
  if new.title is distinct from old.title or new.description is distinct from old.description or new.slug is distinct from old.slug then
    new.pending_changes := jsonb_build_object('title', new.title, 'description', new.description, 'slug', new.slug);
    new.title := old.title;
    new.description := old.description;
    new.slug := old.slug;
    new.submitted_at := now();
  end if;
  return new;
end;
$$;
create trigger listings_hold_digital before insert or update on public.listings
  for each row execute function private.hold_digital_listing();

-- New photos and files of digital products wait for approval
create function private.hold_digital_media()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if private.skips_review() then return new; end if;
  if exists (select 1 from public.listings l where l.id = new.listing_id and l.department = 'digital') then
    new.approved := false;
    update public.listings set submitted_at = coalesce(submitted_at, now())
     where id = new.listing_id and review_status = 'approved';
  end if;
  return new;
end;
$$;
create trigger listing_images_hold before insert on public.listing_images
  for each row execute function private.hold_digital_media();
create trigger listing_files_hold before insert on public.listing_files
  for each row execute function private.hold_digital_media();

-- Photos: unapproved ones only for the owner and staff
drop policy "Photos follow listing visibility" on public.listing_images;
create policy "Photos follow listing visibility"
  on public.listing_images for select to anon, authenticated
  using (approved and exists (select 1 from public.listings l where l.id = listing_id));
create policy "Owners see all their photos" on public.listing_images for select to authenticated
  using (private.owns_store(store_id));
create policy "Staff see all photos" on public.listing_images for select to authenticated
  using ((select private.is_moderator()));

-- Staff may delete rejected photos and files from storage
create policy "Staff delete listing images" on storage.objects for delete to authenticated
  using (bucket_id = 'listing-images' and (select private.is_moderator()));
create policy "Staff delete digital files" on storage.objects for delete to authenticated
  using (bucket_id = 'digital-files' and (select private.is_moderator()));

-- ---------------------------------------------------------------------
-- 3. Downloads: approved files, and only after the seller approves the order
-- ---------------------------------------------------------------------
alter table public.seller_orders add column download_approved_at timestamptz;

-- Orders paid before this migration keep their downloads
update public.seller_orders so set download_approved_at = coalesce(so.delivered_at, so.updated_at, now())
 where so.status in ('paid', 'processing', 'shipped', 'delivered', 'completed')
   and exists (select 1 from public.order_items oi where oi.seller_order_id = so.id and oi.department = 'digital');

create or replace function private.has_purchased(check_listing uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
      from public.order_items oi
      join public.seller_orders so on so.id = oi.seller_order_id
      join public.orders o on o.id = oi.order_id
     where oi.listing_id = check_listing
       and o.buyer_id = (select auth.uid())
       and so.status in ('paid', 'processing', 'shipped', 'delivered', 'completed')
       and so.download_approved_at is not null
  );
$$;

create or replace function private.can_access_digital_file(file_path text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.listing_files f
     where f.path = file_path
       and (private.owns_store(f.store_id) or private.is_moderator() or (f.approved and private.has_purchased(f.listing_id)))
  );
$$;

create or replace function public.request_download(target_file uuid)
returns table (path text, file_name text)
language plpgsql security definer set search_path = ''
as $$
declare
  f record;
begin
  select * into f from public.listing_files where id = target_file;
  if not found or not (private.owns_store(f.store_id) or private.is_moderator() or (f.approved and private.has_purchased(f.listing_id))) then
    raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  if not private.owns_store(f.store_id) and not private.is_moderator() then
    insert into public.download_events (listing_file_id, user_id) values (f.id, auth.uid());
  end if;
  return query select f.path, f.file_name;
end;
$$;

drop policy "Owners and paying buyers view file records" on public.listing_files;
create policy "Owners, staff and approved buyers view file records"
  on public.listing_files for select to authenticated
  using (private.owns_store(store_id) or (select private.is_moderator()) or (approved and private.has_purchased(listing_id)));

-- Digital orders are no longer "delivered" automatically when paid
create or replace function private.auto_deliver_digital()
returns trigger language plpgsql security definer set search_path = ''
as $$ begin return new; end; $$;

-- Marking a digital order delivered (or completed) also approves the download
create function private.approve_download_when_delivered()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status in ('delivered', 'completed') and new.download_approved_at is null
     and exists (select 1 from public.order_items oi where oi.seller_order_id = new.id and oi.department = 'digital') then
    new.download_approved_at := now();
  end if;
  return new;
end;
$$;
create trigger seller_orders_approve_download before update of status on public.seller_orders
  for each row execute function private.approve_download_when_delivered();

-- Seller: "Approve download"
create function public.seller_approve_download(target_seller_order uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  so        public.seller_orders%rowtype;
  physical  boolean;
  buyer     uuid;
begin
  select * into so from public.seller_orders where id = target_seller_order for update;
  if not found or not private.owns_store(so.store_id) then raise exception 'ORDER_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if so.status not in ('paid', 'processing', 'shipped', 'delivered') then raise exception 'NOT_PAID' using errcode = 'check_violation'; end if;
  if not exists (select 1 from public.order_items oi where oi.seller_order_id = so.id and oi.department = 'digital') then
    raise exception 'NO_DIGITAL_ITEMS' using errcode = 'check_violation';
  end if;
  if so.download_approved_at is not null then return 'approved'; end if;

  select exists (select 1 from public.order_items oi where oi.seller_order_id = so.id and oi.department <> 'digital') into physical;
  if not physical and so.status in ('paid', 'processing') then
    perform set_config('marzeneb.actor', 'seller', true);
    perform set_config('marzeneb.note', 'Download approved', true);
    -- digital only: approving = delivered (the buyer gets "order delivered")
    update public.seller_orders set download_approved_at = now(), status = 'delivered', delivered_at = now() where id = so.id;
  else
    update public.seller_orders set download_approved_at = now() where id = so.id;
    select o.buyer_id into buyer from public.orders o where o.id = so.order_id;
    perform private.notify(buyer, 'download_approved', '⬇️ Your download is ready',
      'The seller approved the download for ' || so.order_number || '.', '/orders/' || so.order_id);
  end if;
  return 'approved';
end;
$$;
revoke all on function public.seller_approve_download(uuid) from public, anon;
grant execute on function public.seller_approve_download(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Staff review
-- ---------------------------------------------------------------------
create function public.staff_digital_review_queue()
returns table (listing_id uuid, store_name text, kind text, title text, description text,
               new_title text, new_description text, price_minor bigint, submitted_at timestamptz,
               images jsonb, files jsonb)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return query
  select l.id, s.name,
         case when l.review_status = 'approved' then 'changes' else 'new' end,
         l.title, l.description,
         l.pending_changes ->> 'title', l.pending_changes ->> 'description',
         l.price_minor, l.submitted_at,
         coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'path', i.path, 'thumb_path', i.thumb_path, 'approved', i.approved) order by i.position, i.created_at)
                     from public.listing_images i where i.listing_id = l.id), '[]'::jsonb),
         coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'file_name', f.file_name, 'size_bytes', f.size_bytes, 'approved', f.approved) order by f.created_at)
                     from public.listing_files f where f.listing_id = l.id), '[]'::jsonb)
    from public.listings l
    join public.stores s on s.id = l.store_id
   where l.department = 'digital'
     and l.status <> 'removed'
     and l.submitted_at is not null
     and (l.review_status = 'pending'
          or l.pending_changes is not null
          or exists (select 1 from public.listing_images i where i.listing_id = l.id and not i.approved)
          or exists (select 1 from public.listing_files f where f.listing_id = l.id and not f.approved))
   order by l.submitted_at;
end;
$$;

create function public.staff_approve_digital(target_listing uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  l     public.listings%rowtype;
  owner uuid;
  was_new boolean;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.listings where id = target_listing for update;
  if not found or l.department <> 'digital' then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  if l.status = 'removed' then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  was_new := l.review_status <> 'approved';

  -- (staff skip the hold trigger, so these changes apply directly)
  update public.listings
     set title        = coalesce(l.pending_changes ->> 'title', title),
         description  = case when l.pending_changes ? 'description' then l.pending_changes ->> 'description' else description end,
         slug         = coalesce(l.pending_changes ->> 'slug', slug),
         status       = case when was_new then 'active'::public.listing_status else status end,
         review_status = 'approved', pending_changes = null, submitted_at = null,
         review_note = null, reviewed_at = now(), reviewed_by = auth.uid()
   where id = l.id;
  update public.listing_images set approved = true where listing_id = l.id and not approved;
  update public.listing_files  set approved = true where listing_id = l.id and not approved;

  select s.owner_id into owner from public.stores s where s.id = l.store_id;
  perform private.log_admin_action(case when was_new then 'digital_approved' else 'digital_changes_approved' end,
    'listing', l.id, coalesce(l.pending_changes ->> 'title', l.title), 'Digital product reviewed');
  perform private.notify(owner, 'listing_approved',
    case when was_new then '✅ Your digital product is live' else '✅ Your changes are live' end,
    '“' || coalesce(l.pending_changes ->> 'title', l.title) || '” was approved by Marzeneb.', '/seller/listings');
  return 'approved';
end;
$$;

-- Reject: a new product stays a draft; changes are discarded.
-- Returns the storage paths of rejected photos/files (the app deletes them).
create function public.staff_reject_digital(target_listing uuid, reason text)
returns table (bucket text, path text)
language plpgsql security definer set search_path = ''
as $$
declare
  l     public.listings%rowtype;
  why   text;
  owner uuid;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  select * into l from public.listings where id = target_listing for update;
  if not found or l.department <> 'digital' then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;

  if l.review_status = 'approved' then
    -- the approved version stays live; new photos and files are removed
    update public.listings set pending_changes = null, submitted_at = null, review_note = why, reviewed_at = now(), reviewed_by = auth.uid() where id = l.id;
    return query
      with gone_images as (delete from public.listing_images i where i.listing_id = l.id and not i.approved returning i.path, i.thumb_path),
           gone_files  as (delete from public.listing_files f where f.listing_id = l.id and not f.approved returning f.path)
      select 'listing-images'::text, gi.path from gone_images gi
      union all select 'listing-images', gi.thumb_path from gone_images gi
      union all select 'digital-files', gf.path from gone_files gf;
  else
    update public.listings set review_status = 'rejected', status = 'draft', submitted_at = null,
           review_note = why, reviewed_at = now(), reviewed_by = auth.uid() where id = l.id;
  end if;

  select s.owner_id into owner from public.stores s where s.id = l.store_id;
  perform private.log_admin_action('digital_rejected', 'listing', l.id, l.title, why);
  perform private.notify(owner, 'listing_rejected', '📋 Your digital product needs changes',
    '“' || l.title || '”: ' || why, '/seller/listings/' || l.id);
end;
$$;

revoke all on function public.staff_digital_review_queue() from public, anon;
revoke all on function public.staff_approve_digital(uuid) from public, anon;
revoke all on function public.staff_reject_digital(uuid, text) from public, anon;
grant execute on function public.staff_digital_review_queue() to authenticated;
grant execute on function public.staff_approve_digital(uuid) to authenticated;
grant execute on function public.staff_reject_digital(uuid, text) to authenticated;
