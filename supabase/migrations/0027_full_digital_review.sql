-- =====================================================================
-- MARZENEB — Migration 0027: review the WHOLE digital product
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0026.
--
-- Every change to a live digital product now waits for staff approval:
-- title, description, category, price, "was" price, delivery note and
-- delivery time — plus photos and files (from 0026). Pausing or
-- re-activating does not need review. The approved version stays on sale.
-- Staff see the complete product (and each change side by side).
-- =====================================================================

create or replace function private.hold_digital_listing()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  changes jsonb;
begin
  if new.department <> 'digital' or private.skips_review() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.review_status := 'pending';
    new.pending_changes := null;
    if new.status = 'active' then
      new.status := 'draft';
      new.submitted_at := now();
    end if;
    return new;
  end if;

  if old.review_status <> 'approved' then
    if new.status = 'active' then
      new.status := 'draft';
      new.review_status := 'pending';
      new.submitted_at := now();
      new.review_note := null;
    end if;
    return new;
  end if;

  -- Approved: collect every changed detail; the live product keeps the approved values
  changes := coalesce(old.pending_changes, '{}'::jsonb);
  if new.title is distinct from old.title then changes := changes || jsonb_build_object('title', new.title); new.title := old.title; end if;
  if new.slug is distinct from old.slug then changes := changes || jsonb_build_object('slug', new.slug); new.slug := old.slug; end if;
  if new.description is distinct from old.description then changes := changes || jsonb_build_object('description', new.description); new.description := old.description; end if;
  if new.category_id is distinct from old.category_id then changes := changes || jsonb_build_object('category_id', new.category_id); new.category_id := old.category_id; end if;
  if new.price_minor is distinct from old.price_minor then changes := changes || jsonb_build_object('price_minor', new.price_minor); new.price_minor := old.price_minor; end if;
  if new.compare_at_price_minor is distinct from old.compare_at_price_minor then
    changes := changes || jsonb_build_object('compare_at_price_minor', new.compare_at_price_minor); new.compare_at_price_minor := old.compare_at_price_minor;
  end if;
  if new.delivery_note is distinct from old.delivery_note then changes := changes || jsonb_build_object('delivery_note', new.delivery_note); new.delivery_note := old.delivery_note; end if;
  if new.delivery_days is distinct from old.delivery_days then changes := changes || jsonb_build_object('delivery_days', new.delivery_days); new.delivery_days := old.delivery_days; end if;
  if new.currency is distinct from old.currency then changes := changes || jsonb_build_object('currency', new.currency); new.currency := old.currency; end if;

  if changes is distinct from coalesce(old.pending_changes, '{}'::jsonb) then
    new.pending_changes := changes;
    new.submitted_at := now();
  end if;
  return new;
end;
$$;

-- The complete product for staff, with the proposed changes
drop function public.staff_digital_review_queue();
create function public.staff_digital_review_queue()
returns table (listing_id uuid, store_name text, store_slug text, store_verified boolean, kind text,
               title text, description text, category_name text, price_minor bigint, compare_at_price_minor bigint,
               delivery_note text, delivery_days smallint, status text, created_at timestamptz,
               pending jsonb, pending_category_name text, review_note text, submitted_at timestamptz,
               sales bigint, images jsonb, files jsonb)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  return query
  select l.id, s.name, s.slug, s.verification_status = 'verified',
         case when l.review_status = 'approved' then 'changes' else 'new' end,
         l.title, l.description, c.name, l.price_minor, l.compare_at_price_minor,
         l.delivery_note, l.delivery_days, l.status::text, l.created_at,
         coalesce(l.pending_changes, '{}'::jsonb),
         (select pc.name from public.categories pc where pc.id = (l.pending_changes ->> 'category_id')::smallint),
         l.review_note, l.submitted_at,
         (select count(*) from public.order_items oi where oi.listing_id = l.id),
         coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'path', i.path, 'thumb_path', i.thumb_path, 'approved', i.approved) order by i.position, i.created_at)
                     from public.listing_images i where i.listing_id = l.id), '[]'::jsonb),
         coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'file_name', f.file_name, 'size_bytes', f.size_bytes, 'mime_type', f.mime_type, 'approved', f.approved) order by f.created_at)
                     from public.listing_files f where f.listing_id = l.id), '[]'::jsonb)
    from public.listings l
    join public.stores s on s.id = l.store_id
    join public.categories c on c.id = l.category_id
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
revoke all on function public.staff_digital_review_queue() from public, anon;
grant execute on function public.staff_digital_review_queue() to authenticated;

-- Approve: apply every proposed change
create or replace function public.staff_approve_digital(target_listing uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  l       public.listings%rowtype;
  p       jsonb;
  owner   uuid;
  was_new boolean;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.listings where id = target_listing for update;
  if not found or l.department <> 'digital' or l.status = 'removed' then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  was_new := l.review_status <> 'approved';
  p := coalesce(l.pending_changes, '{}'::jsonb);

  update public.listings
     set title                  = case when p ? 'title' then p ->> 'title' else title end,
         slug                   = case when p ? 'slug' then p ->> 'slug' else slug end,
         description            = case when p ? 'description' then p ->> 'description' else description end,
         category_id            = case when p ? 'category_id' then (p ->> 'category_id')::smallint else category_id end,
         price_minor            = case when p ? 'price_minor' then (p ->> 'price_minor')::bigint else price_minor end,
         compare_at_price_minor = case when p ? 'compare_at_price_minor' then (p ->> 'compare_at_price_minor')::bigint else compare_at_price_minor end,
         delivery_note          = case when p ? 'delivery_note' then p ->> 'delivery_note' else delivery_note end,
         delivery_days          = case when p ? 'delivery_days' then (p ->> 'delivery_days')::smallint else delivery_days end,
         currency               = case when p ? 'currency' then (p ->> 'currency')::char(3) else currency end,
         status        = case when was_new then 'active'::public.listing_status else status end,
         review_status = 'approved', pending_changes = null, submitted_at = null,
         review_note = null, reviewed_at = now(), reviewed_by = auth.uid()
   where id = l.id;
  update public.listing_images set approved = true where listing_id = l.id and not approved;
  update public.listing_files  set approved = true where listing_id = l.id and not approved;

  select s.owner_id into owner from public.stores s where s.id = l.store_id;
  perform private.log_admin_action(case when was_new then 'digital_approved' else 'digital_changes_approved' end,
    'listing', l.id, coalesce(p ->> 'title', l.title), 'Digital product reviewed', jsonb_build_object('changes', p));
  perform private.notify(owner, 'listing_approved',
    case when was_new then '✅ Your digital product is live' else '✅ Your changes are live' end,
    '“' || coalesce(p ->> 'title', l.title) || '” was approved by Marzeneb.', '/seller/listings');
  return 'approved';
end;
$$;
