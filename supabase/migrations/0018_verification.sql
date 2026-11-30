-- =====================================================================
-- MERKEB — Migration 0018: seller verification (✓ Verified badge)
-- Run once in Supabase → SQL Editor, AFTER migrations 0001–0017.
--
--  • A store owner sends a request with 1–3 documents (PDF/JPG/PNG/WebP,
--    max 5 MB each) into a PRIVATE bucket.
--  • Only the owner and staff (admin/moderator) can open the documents.
--  • Staff approve or reject with a reason (audit log + notification).
--  • After the decision the app deletes the documents and records it.
--  • PROTOTYPE: test with sample documents only — never real IDs.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Private document storage
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('verification-docs', 'verification-docs', false, 5242880,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Owner uploads into their own store's folder: {store_id}/{random}.{ext}
create policy "Store owners upload verification documents"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'verification-docs'
    and private.owns_store_folder((storage.foldername(name))[1])
  );

create policy "Owners and staff view verification documents"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'verification-docs'
    and (private.owns_store_folder((storage.foldername(name))[1]) or (select private.is_moderator()))
  );

create policy "Owners and staff delete verification documents"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'verification-docs'
    and (private.owns_store_folder((storage.foldername(name))[1]) or (select private.is_moderator()))
  );

-- ---------------------------------------------------------------------
-- 2. Requests
-- ---------------------------------------------------------------------
create table public.verification_requests (
  id                    uuid primary key default gen_random_uuid(),
  store_id              uuid not null references public.stores (id) on delete cascade,
  submitted_by          uuid not null references auth.users (id) on delete cascade,
  business_name         text not null check (char_length(business_name) between 2 and 120),
  business_type         text not null check (business_type in ('individual', 'registered_business')),
  tin_number            text check (tin_number ~ '^[0-9]{10}$'),
  note                  text check (char_length(note) <= 1000),
  document_paths        text[] not null default '{}',
  document_count        smallint not null check (document_count between 1 and 3),
  status                text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by            uuid references auth.users (id) on delete set null,
  decided_at            timestamptz,
  decision_reason       text,
  documents_deleted_at  timestamptz,
  created_at            timestamptz not null default now()
);
create unique index verification_one_pending on public.verification_requests (store_id) where status = 'pending';
create index verification_requests_queue_idx on public.verification_requests (status, created_at);

alter table public.verification_requests enable row level security;
create policy "Owners see their store's requests; staff see all"
  on public.verification_requests for select to authenticated
  using ((select private.owns_store(store_id)) or (select private.is_moderator()));
grant select on public.verification_requests to authenticated;
-- No direct writes: functions below.

-- ---------------------------------------------------------------------
-- 3. Seller: send a request
-- ---------------------------------------------------------------------
create function public.submit_verification(
  business_name  text,
  business_type  text,
  tin_number     text,
  note           text,
  documents      text[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me     uuid := auth.uid();
  st     public.stores%rowtype;
  doc    text;
  bname  text := btrim(coalesce(submit_verification.business_name, ''));
  tin    text := nullif(btrim(coalesce(submit_verification.tin_number, '')), '');
  new_id uuid;
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  select * into st from public.stores where owner_id = me for update;
  if not found then raise exception 'NO_STORE'; end if;
  if st.status <> 'active' then raise exception 'STORE_SUSPENDED'; end if;
  if st.verification_status = 'verified' then raise exception 'ALREADY_VERIFIED'; end if;
  if st.verification_status = 'pending' then raise exception 'ALREADY_PENDING'; end if;
  if (select count(*) from public.verification_requests
       where store_id = st.id and created_at > now() - interval '30 days') >= 3 then
    raise exception 'TOO_MANY_REQUESTS';
  end if;

  if char_length(bname) not between 2 and 120 then raise exception 'INVALID_BUSINESS_NAME'; end if;
  if submit_verification.business_type not in ('individual', 'registered_business') then raise exception 'INVALID_BUSINESS_TYPE'; end if;
  if tin is not null and tin !~ '^[0-9]{10}$' then raise exception 'INVALID_TIN'; end if;
  if char_length(coalesce(note, '')) > 1000 then raise exception 'INVALID_NOTE'; end if;

  -- Every document must be in THIS store's folder and really uploaded
  if documents is null or cardinality(documents) not between 1 and 3 then raise exception 'INVALID_DOCUMENTS'; end if;
  foreach doc in array documents loop
    if doc !~ ('^' || st.id::text || '/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'verification-docs' and o.name = doc) then
      raise exception 'INVALID_DOCUMENTS';
    end if;
  end loop;

  insert into public.verification_requests
    (store_id, submitted_by, business_name, business_type, tin_number, note, document_paths, document_count)
  values (st.id, me, bname, submit_verification.business_type, tin, nullif(btrim(coalesce(note, '')), ''),
          documents, cardinality(documents))
  returning id into new_id;

  update public.stores set verification_status = 'pending', updated_at = now() where id = st.id;
  return new_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Staff: decide (returns the document paths so the app can delete them)
-- ---------------------------------------------------------------------
create function public.admin_decide_verification(target_request uuid, approve boolean, reason text)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := private.require_reason(reason);
  r   public.verification_requests%rowtype;
  st  public.stores%rowtype;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  select * into r from public.verification_requests where id = target_request for update;
  if not found then raise exception 'REQUEST_NOT_FOUND'; end if;
  if r.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  select * into st from public.stores where id = r.store_id for update;

  update public.verification_requests
     set status = case when approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decision_reason = why
   where id = r.id;
  update public.stores
     set verification_status = case when approve then 'verified'::public.verification_status else 'rejected'::public.verification_status end,
         updated_at = now()
   where id = st.id;

  perform private.notify(st.owner_id,
    case when approve then 'verification_approved' else 'verification_rejected' end,
    case when approve then '✓ Your store is now Verified' else 'Your verification request was not approved' end,
    case when approve then '"' || st.name || '" now shows the ✓ Verified badge. ' || why
         else why || ' — you can send a new request with clearer documents.' end,
    '/seller/verification');
  perform private.log_admin_action(case when approve then 'verification.approve' else 'verification.reject' end,
    'verification', r.id, st.name, why, jsonb_build_object('store_id', st.id, 'documents', r.document_count));
  return r.document_paths;
end;
$$;

-- After the app deleted the files from storage
create function public.mark_verification_documents_deleted(target_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  update public.verification_requests
     set document_paths = '{}', documents_deleted_at = now()
   where id = target_request and status <> 'pending'
     and not exists (
       select 1 from storage.objects o
        where o.bucket_id = 'verification-docs' and o.name = any (verification_requests.document_paths)
     );
end;
$$;

-- Staff: remove the badge later (e.g. after complaints)
create function public.admin_revoke_verification(target_store uuid, reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := private.require_reason(reason);
  st  public.stores%rowtype;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED'; end if;
  select * into st from public.stores where id = target_store for update;
  if not found then raise exception 'STORE_NOT_FOUND'; end if;
  if st.verification_status <> 'verified' then raise exception 'NOT_VERIFIED'; end if;
  update public.stores set verification_status = 'unverified', updated_at = now() where id = st.id;
  perform private.notify(st.owner_id, 'verification_revoked', 'Your ✓ Verified badge was removed',
    why || ' — contact support if you have questions.', '/seller/verification');
  perform private.log_admin_action('verification.revoke', 'store', st.id, st.name, why);
end;
$$;

revoke all on function public.submit_verification(text, text, text, text, text[]) from public, anon;
revoke all on function public.admin_decide_verification(uuid, boolean, text) from public, anon;
revoke all on function public.mark_verification_documents_deleted(uuid) from public, anon;
revoke all on function public.admin_revoke_verification(uuid, text) from public, anon;
grant execute on function public.submit_verification(text, text, text, text, text[]) to authenticated;
grant execute on function public.admin_decide_verification(uuid, boolean, text) to authenticated;
grant execute on function public.mark_verification_documents_deleted(uuid) to authenticated;
grant execute on function public.admin_revoke_verification(uuid, text) to authenticated;
