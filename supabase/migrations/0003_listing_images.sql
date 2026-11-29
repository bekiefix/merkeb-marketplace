-- =====================================================================
-- MERKEB — Migration 0003: listing photos
-- Run once in Supabase → SQL Editor, AFTER migrations 0001 and 0002.
--
-- Files live in the Supabase Storage bucket "listing-images" at:
--     {store_id}/{listing_id}/{photo_id}.webp         (large, max 1600 px)
--     {store_id}/{listing_id}/{photo_id}_thumb.webp   (thumbnail, 480 px)
--
-- Security model:
--   • Anyone can VIEW photos (the bucket is public, like product photos
--     on any shop). Photo records follow the listing's visibility.
--   • Only the store owner can ADD or DELETE photos, and only inside
--     their own store's folder.
--   • Max 6 photos per listing, max 2 MB per file, images only.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The storage bucket
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'listing-images',
  'listing-images',
  true,
  2097152,                                          -- 2 MB per file
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Photo records
-- ---------------------------------------------------------------------
create table public.listing_images (
  id          uuid primary key default gen_random_uuid(),
  listing_id  uuid not null references public.listings (id) on delete cascade,
  store_id    uuid not null references public.stores (id) on delete cascade,
  path        text not null unique,
  thumb_path  text not null unique,
  width       smallint check (width between 1 and 4000),
  height      smallint check (height between 1 and 4000),
  position    integer not null default 0 check (position between -100000 and 100000),
  created_at  timestamptz not null default now(),
  -- Files must sit in this store's / this listing's folder
  constraint path_in_folder  check (path       like store_id::text || '/' || listing_id::text || '/%'),
  constraint thumb_in_folder check (thumb_path like store_id::text || '/' || listing_id::text || '/%')
);
create index listing_images_listing_idx on public.listing_images (listing_id, position, created_at);

-- Max 6 photos per listing; listing must belong to the given store.
create function private.check_listing_image()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.listings where id = new.listing_id and store_id = new.store_id) then
    raise exception 'Listing does not belong to this store' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.listing_images where listing_id = new.listing_id) >= 6 then
    raise exception 'A listing can have at most 6 photos' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger listing_images_check
  before insert on public.listing_images
  for each row execute function private.check_listing_image();

-- ---------------------------------------------------------------------
-- 3. Helper: does the current user own the store named by a folder?
--    (Safe with any text: returns false instead of failing.)
-- ---------------------------------------------------------------------
create function private.owns_store_folder(folder text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select folder ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and exists (
       select 1 from public.stores
       where id = folder::uuid and owner_id = (select auth.uid())
     );
$$;

-- ---------------------------------------------------------------------
-- 4. ROW-LEVEL SECURITY on photo records
-- ---------------------------------------------------------------------
alter table public.listing_images enable row level security;

-- You can see a photo if you can see its listing (listing rules apply).
create policy "Photos follow listing visibility"
  on public.listing_images for select
  to anon, authenticated
  using (exists (select 1 from public.listings l where l.id = listing_id));

create policy "Owners can add photos to their listings"
  on public.listing_images for insert
  to authenticated
  with check (private.owns_store(store_id));

create policy "Owners can reorder their photos"
  on public.listing_images for update
  to authenticated
  using (private.owns_store(store_id))
  with check (private.owns_store(store_id));

create policy "Owners can delete their photos"
  on public.listing_images for delete
  to authenticated
  using (private.owns_store(store_id));

revoke all on public.listing_images from anon, authenticated;
grant select on public.listing_images to anon, authenticated;
grant insert (listing_id, store_id, path, thumb_path, width, height, position)
  on public.listing_images to authenticated;
grant update (position) on public.listing_images to authenticated;
grant delete on public.listing_images to authenticated;

-- ---------------------------------------------------------------------
-- 5. STORAGE rules for the bucket files
--    (Public viewing works through the public URL; these rules
--     control uploading and deleting.)
-- ---------------------------------------------------------------------
create policy "Store owners upload listing images"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'listing-images'
    and private.owns_store_folder((storage.foldername(name))[1])
  );

create policy "Store owners delete listing images"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'listing-images'
    and private.owns_store_folder((storage.foldername(name))[1])
  );

-- Needed so the owner's delete request can find the file first.
create policy "Store owners view their own listing image files"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'listing-images'
    and private.owns_store_folder((storage.foldername(name))[1])
  );

revoke all on function private.owns_store_folder(text) from public, anon;
grant execute on function private.owns_store_folder(text) to authenticated;
revoke all on function private.check_listing_image() from public, anon, authenticated;
