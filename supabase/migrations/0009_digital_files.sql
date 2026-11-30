-- =====================================================================
-- MERKEB — Migration 0009: digital product files (private downloads)
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0008.
--
-- Files live in the PRIVATE bucket "digital-files" at:
--     {store_id}/{listing_id}/{file_id}.{ext}
-- Nobody can open a file by URL. Merkeb creates a download link that
-- expires after 5 minutes, and only for:
--   • the store owner, or
--   • a buyer with a PAID order containing that listing.
-- Every buyer download is recorded in download_events.
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'digital-files',
  'digital-files',
  false,                                   -- PRIVATE
  26214400,                                -- 25 MB per file
  array[
    'application/pdf', 'application/zip', 'application/x-zip-compressed', 'application/epub+zip',
    'audio/mpeg', 'audio/mp4', 'video/mp4', 'image/png', 'image/jpeg', 'text/plain',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]
)
on conflict (id) do nothing;

create table public.listing_files (
  id          uuid primary key default gen_random_uuid(),
  listing_id  uuid not null references public.listings (id) on delete cascade,
  store_id    uuid not null references public.stores (id) on delete cascade,
  path        text not null unique,
  file_name   text not null check (char_length(file_name) between 1 and 150),
  size_bytes  bigint not null check (size_bytes between 1 and 26214400),
  mime_type   text not null,
  created_at  timestamptz not null default now(),
  constraint file_in_folder check (path like store_id::text || '/' || listing_id::text || '/%')
);
create index listing_files_listing_idx on public.listing_files (listing_id, created_at);

create table public.download_events (
  id               bigint generated always as identity primary key,
  listing_file_id  uuid not null references public.listing_files (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  created_at       timestamptz not null default now()
);
create index download_events_file_idx on public.download_events (listing_file_id, created_at);

-- Only digital listings get files; max 5 per listing; listing must be in that store.
create function private.check_listing_file()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.listings
                  where id = new.listing_id and store_id = new.store_id and department = 'digital') then
    raise exception 'Files can only be added to your own digital listings' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.listing_files where listing_id = new.listing_id) >= 5 then
    raise exception 'A listing can have at most 5 files' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger listing_files_check
  before insert on public.listing_files
  for each row execute function private.check_listing_file();

-- Has the current user PAID for this listing?
create function private.has_purchased(check_listing uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.order_items oi
      join public.seller_orders so on so.id = oi.seller_order_id
      join public.orders o on o.id = oi.order_id
     where oi.listing_id = check_listing
       and o.buyer_id = (select auth.uid())
       and so.status in ('paid', 'processing', 'shipped', 'delivered', 'completed')
  );
$$;

-- Can the current user download the file stored at this path?
create function private.can_access_digital_file(file_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.listing_files f
     where f.path = file_path
       and (private.owns_store(f.store_id) or private.has_purchased(f.listing_id))
  );
$$;

-- Buyer asks to download: checks purchase, records it, returns the file path.
create function public.request_download(target_file uuid)
returns table (path text, file_name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
begin
  select * into f from public.listing_files where id = target_file;
  if not found or not (private.owns_store(f.store_id) or private.has_purchased(f.listing_id)) then
    raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  if not private.owns_store(f.store_id) then
    insert into public.download_events (listing_file_id, user_id) values (f.id, auth.uid());
  end if;
  return query select f.path, f.file_name;
end;
$$;

-- ---------------------------------------------------------------------
-- RLS on file records
-- ---------------------------------------------------------------------
alter table public.listing_files   enable row level security;
alter table public.download_events enable row level security;

create policy "Owners and paying buyers view file records"
  on public.listing_files for select
  to authenticated
  using (private.owns_store(store_id) or private.has_purchased(listing_id));

create policy "Owners add files to their listings"
  on public.listing_files for insert
  to authenticated
  with check (private.owns_store(store_id));

create policy "Owners delete their files"
  on public.listing_files for delete
  to authenticated
  using (private.owns_store(store_id));

create policy "Owners view downloads of their files"
  on public.download_events for select
  to authenticated
  using (exists (select 1 from public.listing_files f where f.id = listing_file_id and private.owns_store(f.store_id)));

revoke all on public.listing_files, public.download_events from anon, authenticated;
grant select, delete on public.listing_files to authenticated;
grant insert (listing_id, store_id, path, file_name, size_bytes, mime_type) on public.listing_files to authenticated;
grant select on public.download_events to authenticated;

-- ---------------------------------------------------------------------
-- STORAGE rules for the private bucket
-- ---------------------------------------------------------------------
create policy "Store owners upload digital files"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'digital-files' and private.owns_store_folder((storage.foldername(name))[1]));

create policy "Store owners delete digital files"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'digital-files' and private.owns_store_folder((storage.foldername(name))[1]));

-- Reading (needed to create a short download link): owner or paying buyer only
create policy "Owners and paying buyers read digital files"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'digital-files'
    and (private.owns_store_folder((storage.foldername(name))[1]) or private.can_access_digital_file(name))
  );

revoke all on function public.request_download(uuid) from public, anon;
grant execute on function public.request_download(uuid) to authenticated;
revoke all on function private.has_purchased(uuid) from public, anon;
revoke all on function private.can_access_digital_file(text) from public, anon;
grant execute on function private.has_purchased(uuid) to authenticated;
grant execute on function private.can_access_digital_file(text) to authenticated;
revoke all on function private.check_listing_file() from public, anon, authenticated;
