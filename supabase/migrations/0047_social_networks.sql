-- =====================================================================
-- MARZENEB — Migration 0047: social media icons managed by the Designer
-- Run once in Supabase → SQL Editor, after 0046.
--
--  • The list of social networks sellers can add (TikTok, Instagram, …) now
--    lives in the database. Designers can rename them, upload their own icon
--    (SVG/PNG/WebP), set the circle colour, reorder, hide/restore them, and
--    add NEW networks (e.g. Threads, Pinterest) with a link pattern like
--    https://www.threads.net/@{handle}.
--  • Hiding a network keeps sellers' usernames: they show again on restore.
--  • Marzeneb's own accounts (shown as icons in the website footer).
-- =====================================================================

create table public.social_networks (
  id            text primary key check (id ~ '^[a-z][a-z0-9_]{0,19}$'),
  name          text not null check (char_length(trim(name)) between 1 and 40),
  builtin       boolean not null default false,
  -- custom networks only: where a username goes, e.g. https://www.threads.net/@{handle}
  link_template text check (link_template is null or (
                  link_template ~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/[^\s<>"{}]*\{handle\}[^\s<>"{}]*$'
                  and link_template !~ '\{handle\}.*\{handle\}')),
  prefix        text not null default '' check (prefix in ('', '@')),
  placeholder   text not null default '' check (char_length(placeholder) <= 60),
  help          text not null default '' check (char_length(help) <= 160),
  icon_path     text check (icon_path is null or icon_path ~ '^social/[a-z0-9-]{8,60}\.(svg|png|webp)$'),
  bg_color      text check (bg_color is null or bg_color ~ '^#[0-9a-fA-F]{6}$'),
  enabled       boolean not null default true,
  sort          integer not null default 100,
  updated_at    timestamptz not null default now(),
  check (builtin or link_template is not null)
);
alter table public.social_networks enable row level security;
create policy "Anyone sees social networks" on public.social_networks for select to anon, authenticated using (true);
revoke all on public.social_networks from anon, authenticated;
grant select on public.social_networks to anon, authenticated;

insert into public.social_networks (id, name, builtin, placeholder, help, sort) values
  ('tiktok', 'TikTok', true, 'abebe.phones', 'Your TikTok username (or paste your profile link)', 10),
  ('instagram', 'Instagram', true, 'abebe_phones', 'Your Instagram username', 20),
  ('facebook', 'Facebook', true, 'abebephones', 'Your page name from facebook.com/… (or paste the link)', 30),
  ('telegram', 'Telegram', true, 'abebephones', 'Your Telegram username or channel (t.me/…)', 40),
  ('youtube', 'YouTube', true, '@abebephones', 'Your channel handle, like @abebephones (or paste the link)', 50),
  ('whatsapp', 'WhatsApp', true, '0911 22 33 44', 'Phone number for WhatsApp chats (Ethiopian numbers can start with 09)', 60),
  ('x', 'X (Twitter)', true, 'abebe_ph', 'Your X username', 70),
  ('linkedin', 'LinkedIn', true, 'company/abebe-phones', 'Paste your LinkedIn page or profile link', 80),
  ('website', 'Website', true, 'https://abebe.et', 'Your own website (must start with https://)', 90)
on conflict (id) do nothing;
-- (built-ins keep their link rules in the app; the prefix column is only used by custom networks)

-- ---------------------------------------------------------------------
-- Store links: any known network; custom networks use a simple username rule
-- ---------------------------------------------------------------------
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.store_social_links'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%tiktok%' loop
    execute format('alter table public.store_social_links drop constraint %I', c.conname);
  end loop;
end $$;

create function private.social_handle_ok(network text, handle text)
returns boolean
language sql immutable set search_path = ''
as $$
  select case network
      when 'tiktok'    then handle ~ '^[A-Za-z0-9_.]{2,24}$'
      when 'instagram' then handle ~ '^[A-Za-z0-9_.]{1,30}$'
      when 'facebook'  then handle ~ '^[A-Za-z0-9.]{5,50}$|^profile\.php\?id=[0-9]{5,20}$'
      when 'telegram'  then handle ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'
      when 'youtube'   then handle ~ '^@[A-Za-z0-9_.-]{3,30}$|^channel/UC[A-Za-z0-9_-]{22}$'
      when 'whatsapp'  then handle ~ '^[1-9][0-9]{8,14}$'
      when 'x'         then handle ~ '^[A-Za-z0-9_]{1,15}$'
      when 'linkedin'  then handle ~ '^(in|company)/[A-Za-z0-9_-]{2,100}$'
      when 'website'   then handle ~ '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(/[^\s<>"]{0,200})?$'
      else handle ~ '^[A-Za-z0-9_.-]{1,60}$'
    end;
$$;

alter table public.store_social_links add constraint store_social_links_handle_ok check (private.social_handle_ok(network, handle));
alter table public.store_social_links add constraint store_social_links_network_fk
  foreign key (network) references public.social_networks (id) on update cascade;

-- Hidden networks are not shown to buyers
drop policy "Anyone sees links of active stores" on public.store_social_links;
create policy "Anyone sees links of active stores" on public.store_social_links for select to anon, authenticated
  using (exists (select 1 from public.stores s where s.id = store_id and s.status = 'active')
         and exists (select 1 from public.social_networks n where n.id = network and n.enabled));

-- Saving replaces only the networks that are shown (hidden ones keep their username)
create or replace function public.seller_set_social_links(links jsonb)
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
  delete from public.store_social_links l
   where l.store_id = st and exists (select 1 from public.social_networks n where n.id = l.network and n.enabled);
  for k, v in select key, trim(value) from jsonb_each_text(links) loop
    if v <> '' then
      if not exists (select 1 from public.social_networks n where n.id = k and n.enabled) then
        raise exception 'INVALID_%', upper(k) using errcode = 'check_violation';
      end if;
      begin
        insert into public.store_social_links (store_id, network, handle) values (st, k, v);
      exception when check_violation then
        raise exception 'INVALID_%', upper(k) using errcode = 'check_violation';
      end;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Marzeneb's own accounts (footer)
-- ---------------------------------------------------------------------
create table public.site_social_links (
  network    text primary key references public.social_networks (id) on update cascade,
  handle     text not null check (private.social_handle_ok(network, handle)),
  updated_at timestamptz not null default now()
);
alter table public.site_social_links enable row level security;
create policy "Anyone sees Marzeneb's accounts" on public.site_social_links for select to anon, authenticated
  using (exists (select 1 from public.social_networks n where n.id = network and n.enabled));
revoke all on public.site_social_links from anon, authenticated;
grant select on public.site_social_links to anon, authenticated;

create function public.designer_set_site_social(links jsonb, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  why text;
  k   text;
  v   text;
begin
  if not private.is_designer() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if jsonb_typeof(links) <> 'object' then raise exception 'INVALID_LINKS' using errcode = 'check_violation'; end if;
  delete from public.site_social_links l where exists (select 1 from public.social_networks n where n.id = l.network and n.enabled);
  for k, v in select key, trim(value) from jsonb_each_text(links) loop
    if v <> '' then
      if not exists (select 1 from public.social_networks n where n.id = k and n.enabled) then
        raise exception 'INVALID_%', upper(k) using errcode = 'check_violation';
      end if;
      begin
        insert into public.site_social_links (network, handle) values (k, v);
      exception when check_violation then
        raise exception 'INVALID_%', upper(k) using errcode = 'check_violation';
      end;
    end if;
  end loop;
  perform private.log_admin_action('design.site_social', 'settings', null, 'Marzeneb social accounts', why);
end;
$$;
revoke all on function public.designer_set_site_social(jsonb, text) from public, anon;
grant execute on function public.designer_set_site_social(jsonb, text) to authenticated;

-- ---------------------------------------------------------------------
-- Designer: add / edit a network. net = {"id","name","link_template","prefix",
-- "placeholder","help","icon_path","bg_color","enabled"}. For built-ins the
-- id and link rules can't change. Returns the old icon path (to delete the file).
-- ---------------------------------------------------------------------
create function public.designer_save_network(net jsonb, reason text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  why  text;
  nid  text := lower(trim(coalesce(net ->> 'id', '')));
  cur  public.social_networks;
  old_icon text;
begin
  if not private.is_designer() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  select * into cur from public.social_networks where id = nid for update;
  begin
    if cur.id is null then
      insert into public.social_networks (id, name, builtin, link_template, prefix, placeholder, help, icon_path, bg_color, enabled, sort)
      values (nid, trim(net ->> 'name'), false, nullif(trim(coalesce(net ->> 'link_template', '')), ''),
              coalesce(net ->> 'prefix', ''), coalesce(trim(net ->> 'placeholder'), ''), coalesce(trim(net ->> 'help'), ''),
              nullif(net ->> 'icon_path', ''), nullif(net ->> 'bg_color', ''), coalesce((net ->> 'enabled')::boolean, true),
              coalesce((select max(sort) from public.social_networks), 0) + 10);
    else
      old_icon := cur.icon_path;
      update public.social_networks
         set name = trim(net ->> 'name'),
             link_template = case when builtin then null else nullif(trim(coalesce(net ->> 'link_template', '')), '') end,
             prefix = case when builtin then '' else coalesce(net ->> 'prefix', '') end,
             placeholder = coalesce(trim(net ->> 'placeholder'), ''), help = coalesce(trim(net ->> 'help'), ''),
             icon_path = case when net ? 'icon_path' then nullif(net ->> 'icon_path', '') else icon_path end,
             bg_color = nullif(net ->> 'bg_color', ''),
             enabled = coalesce((net ->> 'enabled')::boolean, enabled),
             updated_at = now()
       where id = nid;
    end if;
  exception when check_violation or not_null_violation or invalid_text_representation then
    raise exception 'INVALID_NETWORK' using errcode = 'check_violation';
  end;
  perform private.log_admin_action(case when cur.id is null then 'design.network_add' else 'design.network_edit' end, 'settings', null, nid, why);
  return case when old_icon is distinct from (select icon_path from public.social_networks where id = nid) then old_icon end;
end;
$$;
revoke all on function public.designer_save_network(jsonb, text) from public, anon;
grant execute on function public.designer_save_network(jsonb, text) to authenticated;

-- Hide (keeps everyone's usernames) or show again
create function public.designer_hide_network(target text, hide boolean, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text;
begin
  if not private.is_designer() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  update public.social_networks set enabled = not coalesce(hide, true), updated_at = now() where id = target;
  if not found then raise exception 'NOT_FOUND' using errcode = 'no_data_found'; end if;
  perform private.log_admin_action(case when hide then 'design.network_hide' else 'design.network_show' end, 'settings', null, target, why);
end;
$$;
revoke all on function public.designer_hide_network(text, boolean, text) from public, anon;
grant execute on function public.designer_hide_network(text, boolean, text) to authenticated;

-- New order: the ids in the order they should appear (others go after)
create function public.designer_order_networks(ids text[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_designer() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  update public.social_networks n
     set sort = coalesce((select o.i * 10 from unnest(ids) with ordinality o(id, i) where o.id = n.id), 10000 + n.sort),
         updated_at = now()
   where n.id is not null;
end;
$$;
revoke all on function public.designer_order_networks(text[]) from public, anon;
grant execute on function public.designer_order_networks(text[]) to authenticated;
