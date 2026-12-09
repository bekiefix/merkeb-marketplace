-- =====================================================================
-- MARZENEB — Migration 0038: store social media links
-- Run once in Supabase → SQL Editor, after 0037.
--
-- Store owners add their usernames on TikTok, Instagram, Facebook, Telegram,
-- YouTube, WhatsApp, X, LinkedIn and their own website. Marzeneb saves only
-- the username (or number / address) and builds the link itself, so a link can
-- only ever go to the real network.
-- =====================================================================

create table public.store_social_links (
  store_id   uuid not null references public.stores (id) on delete cascade,
  network    text not null check (network in ('tiktok', 'instagram', 'facebook', 'telegram', 'youtube', 'whatsapp', 'x', 'linkedin', 'website')),
  handle     text not null,
  updated_at timestamptz not null default now(),
  primary key (store_id, network),
  check (
    case network
      when 'tiktok'    then handle ~ '^[A-Za-z0-9_.]{2,24}$'
      when 'instagram' then handle ~ '^[A-Za-z0-9_.]{1,30}$'
      when 'facebook'  then handle ~ '^[A-Za-z0-9.]{5,50}$|^profile\.php\?id=[0-9]{5,20}$'
      when 'telegram'  then handle ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'
      when 'youtube'   then handle ~ '^@[A-Za-z0-9_.-]{3,30}$|^channel/UC[A-Za-z0-9_-]{22}$'
      when 'whatsapp'  then handle ~ '^[1-9][0-9]{8,14}$'
      when 'x'         then handle ~ '^[A-Za-z0-9_]{1,15}$'
      when 'linkedin'  then handle ~ '^(in|company)/[A-Za-z0-9_-]{2,100}$'
      when 'website'   then handle ~ '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(/[^\s<>"]{0,200})?$'
    end
  )
);
create index store_social_links_store_idx on public.store_social_links (store_id);

alter table public.store_social_links enable row level security;
create policy "Anyone sees links of active stores" on public.store_social_links for select to anon, authenticated
  using (exists (select 1 from public.stores s where s.id = store_id and s.status = 'active'));
create policy "Owners see their links" on public.store_social_links for select to authenticated
  using (exists (select 1 from public.stores s where s.id = store_id and s.owner_id = (select auth.uid())));
create policy "Staff see all links" on public.store_social_links for select to authenticated using (private.is_moderator());
revoke all on public.store_social_links from anon, authenticated;
grant select on public.store_social_links to anon, authenticated;

-- Replaces all of the owner's links at once: {"tiktok": "abebe.phones", "whatsapp": "251911223344", ...}
create function public.seller_set_social_links(links jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  st uuid;
  k  text;
  v  text;
begin
  if me is null or private.is_suspended(me) then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  if jsonb_typeof(links) <> 'object' then raise exception 'INVALID_LINKS' using errcode = 'check_violation'; end if;
  select id into st from public.stores where owner_id = me and status = 'active';
  if st is null then raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found'; end if;
  delete from public.store_social_links where store_id = st;
  for k, v in select key, trim(value) from jsonb_each_text(links) loop
    if v <> '' then
      begin
        insert into public.store_social_links (store_id, network, handle) values (st, k, v);
      exception when check_violation then
        raise exception 'INVALID_%', upper(k) using errcode = 'check_violation';
      end;
    end if;
  end loop;
end;
$$;

-- Moderators remove a store's links (scams, abuse)
create function public.staff_clear_social_links(target_store uuid, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text; owner uuid; nm text;
begin
  if not private.is_moderator() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  select owner_id, name into owner, nm from public.stores where id = target_store;
  if owner is null then raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found'; end if;
  delete from public.store_social_links where store_id = target_store;
  perform private.notify(owner, 'social_links_removed', 'Your social media links were removed', why, '/seller/social');
  perform private.log_admin_action('store.social_links_removed', 'store', target_store, nm, why);
end;
$$;

revoke all on function public.seller_set_social_links(jsonb) from public, anon;
grant execute on function public.seller_set_social_links(jsonb) to authenticated;
revoke all on function public.staff_clear_social_links(uuid, text) from public, anon;
grant execute on function public.staff_clear_social_links(uuid, text) to authenticated;
