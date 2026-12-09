-- =====================================================================
-- MARZENEB — Migration 0036: site design, slideshow, banner ads, Designer
-- Run once in Supabase → SQL Editor, after 0035.
--
--  • New staff role "designer": changes colours, font, corners, logo,
--    the announcement bar, the menu, the footer, the home page rows and
--    the slideshow — without code. Every save is kept so it can be undone.
--  • Home slideshow: designer slides + paid banner ads from sellers.
--  • Banner ads: a seller uploads a wide banner linking to their store or
--    one of their listings, picks the number of days, pays Marzeneb by
--    transfer; an admin confirms the payment and a designer or moderator
--    approves the picture. Then it runs for the days paid.
--  • "Popular" ranking for the product rows, the category slideshows and
--    the mega menu: recent sales, views and reviews.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Designer role
-- ---------------------------------------------------------------------
alter type public.staff_role add value if not exists 'designer';

-- Written with text comparisons so this file works in one transaction
create function private.is_designer()
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  return exists (select 1 from public.user_roles where user_id = auth.uid() and role::text in ('admin', 'designer'));
end;
$$;
revoke all on function private.is_designer() from public, anon;
grant execute on function private.is_designer() to authenticated;

-- Admins give or take staff roles (never "admin" — that stays a database-only step)
create function public.admin_set_staff_role(target_user uuid, role_name text, give boolean, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if role_name not in ('moderator', 'support', 'designer') then raise exception 'INVALID_ROLE' using errcode = 'check_violation'; end if;
  if not exists (select 1 from public.profiles where id = target_user) then raise exception 'USER_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if give then
    insert into public.user_roles (user_id, role)
    select target_user, role_name::public.staff_role
     where not exists (select 1 from public.user_roles where user_id = target_user and role::text = role_name);
  else
    delete from public.user_roles where user_id = target_user and role::text = role_name;
  end if;
  perform private.log_admin_action(case when give then 'role.grant' else 'role.remove' end, 'user', target_user, role_name, why);
end;
$$;
revoke all on function public.admin_set_staff_role(uuid, text, boolean, text) from public, anon;
grant execute on function public.admin_set_staff_role(uuid, text, boolean, text) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Pictures for the site (logo, slides): bucket "site-images", designers only
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-images', 'site-images', true, 3145728, array['image/webp', 'image/jpeg', 'image/png', 'image/svg+xml'])
on conflict (id) do nothing;

create policy "Designers upload site images" on storage.objects for insert to authenticated
  with check (bucket_id = 'site-images' and private.is_designer());
create policy "Designers delete site images" on storage.objects for delete to authenticated
  using (bucket_id = 'site-images' and private.is_designer());
create policy "Designers list site images" on storage.objects for select to authenticated
  using (bucket_id = 'site-images' and private.is_designer());

-- ---------------------------------------------------------------------
-- 3. The design itself (one row) and its history
-- ---------------------------------------------------------------------
create table public.site_design (
  id            boolean primary key default true check (id),
  theme         jsonb not null,
  logo_path     text,
  announcement  jsonb not null,
  menu          jsonb not null,
  footer        jsonb not null,
  home          jsonb not null,
  updated_at    timestamptz not null default now(),
  updated_by    uuid references auth.users (id) on delete set null,
  check (jsonb_typeof(theme) = 'object' and jsonb_typeof(announcement) = 'object'
         and jsonb_typeof(menu) = 'array' and jsonb_typeof(footer) = 'array' and jsonb_typeof(home) = 'array'),
  check (pg_column_size(menu) + pg_column_size(footer) + pg_column_size(home) + pg_column_size(announcement) < 120000)
);

insert into public.site_design (theme, announcement, menu, footer, home) values (
  '{"brand":"#0f4c4a","accent":"#d4a017","background":"#f7f4ec","text":"#1f2933","radius":"rounded","font":"inter"}',
  '{"enabled":false,"href":null,"text":{"en":"","am":"","om":"","ar":"","fr":""}}',
  '[
    {"href":"/search?q=&sort=newest","label":{"en":"New arrivals","am":"አዲስ የገቡ","om":"Kan haaraa","ar":"وصل حديثًا","fr":"Nouveautés"}},
    {"href":"/d/physical","label":{"en":"Products","am":"ምርቶች","om":"Oomishaalee","ar":"المنتجات","fr":"Produits"}},
    {"href":"/d/service","label":{"en":"Services","am":"አገልግሎቶች","om":"Tajaajiloota","ar":"الخدمات","fr":"Services"}},
    {"href":"/d/digital","label":{"en":"Digital","am":"ዲጂታል","om":"Dijitaalaa","ar":"رقمي","fr":"Numérique"}},
    {"href":"/seller","label":{"en":"Sell on Marzeneb","am":"በመርዘነብ ይሽጡ","om":"Marzeneb irratti gurguri","ar":"بِع على مرزنب","fr":"Vendre sur Marzeneb"}},
    {"href":"/courier/apply","label":{"en":"Deliver with us","am":"ከእኛ ጋር ያድርሱ","om":"Nu waliin geessi","ar":"وصّل معنا","fr":"Livrez avec nous"}},
    {"href":"/help","label":{"en":"Help","am":"እገዛ","om":"Gargaarsa","ar":"المساعدة","fr":"Aide"}}
  ]',
  '[
    {"title":{"en":"Shop with us","am":"ከእኛ ጋር ይግዙ","om":"Nu waliin bitadhu","ar":"تسوّق معنا","fr":"Achetez avec nous"},"links":[
      {"href":"/d/physical","label":{"en":"Products","am":"ምርቶች","om":"Oomishaalee","ar":"المنتجات","fr":"Produits"}},
      {"href":"/d/digital","label":{"en":"Digital products","am":"ዲጂታል ምርቶች","om":"Oomishaalee dijitaalaa","ar":"منتجات رقمية","fr":"Produits numériques"}},
      {"href":"/d/service","label":{"en":"Services","am":"አገልግሎቶች","om":"Tajaajiloota","ar":"الخدمات","fr":"Services"}}]},
    {"title":{"en":"Make money with us","am":"ከእኛ ጋር ገቢ ያግኙ","om":"Nu waliin galii argadhu","ar":"اربح معنا","fr":"Gagnez avec nous"},"links":[
      {"href":"/seller","label":{"en":"Sell on Marzeneb","am":"በመርዘነብ ይሽጡ","om":"Marzeneb irratti gurguri","ar":"بِع على مرزنب","fr":"Vendre sur Marzeneb"}},
      {"href":"/courier/apply","label":{"en":"Become a courier","am":"መልእክተኛ ይሁኑ","om":"Geessituu ta''i","ar":"كن مندوب توصيل","fr":"Devenir coursier"}},
      {"href":"/account/referrals","label":{"en":"Invite friends","am":"ጓደኞችን ይጋብዙ","om":"Hiriyoota affeeri","ar":"ادعُ أصدقاءك","fr":"Inviter des amis"}}]},
    {"title":{"en":"Let us help you","am":"እንርዳዎ","om":"Si haa gargaarru","ar":"دعنا نساعدك","fr":"Besoin d''aide ?"},"links":[
      {"href":"/account","label":{"en":"Your account","am":"መለያዎ","om":"Herrega kee","ar":"حسابك","fr":"Votre compte"}},
      {"href":"/orders","label":{"en":"Your orders","am":"ትዕዛዞችዎ","om":"Ajajawwan kee","ar":"طلباتك","fr":"Vos commandes"}},
      {"href":"/help","label":{"en":"Help","am":"እገዛ","om":"Gargaarsa","ar":"المساعدة","fr":"Aide"}},
      {"href":"/help/tickets","label":{"en":"Contact support","am":"ድጋፍን ያግኙ","om":"Deeggarsa qunnami","ar":"تواصل مع الدعم","fr":"Contacter le support"}}]}
  ]',
  '[
    {"type":"slideshow"},
    {"type":"row","source":"new","title":{"en":"New arrivals","am":"አዲስ የገቡ","om":"Kan haaraa dhufan","ar":"وصل حديثًا","fr":"Nouveautés"}},
    {"type":"row","source":"popular","title":{"en":"Popular right now","am":"አሁን ተወዳጅ","om":"Amma beekamoo","ar":"الأكثر رواجًا الآن","fr":"Populaire en ce moment"}},
    {"type":"row","source":"services","title":{"en":"Top services","am":"ምርጥ አገልግሎቶች","om":"Tajaajiloota filatamoo","ar":"أفضل الخدمات","fr":"Meilleurs services"}},
    {"type":"row","source":"digital","title":{"en":"Digital picks","am":"የተመረጡ ዲጂታል ምርቶች","om":"Dijitaalaa filataman","ar":"مختارات رقمية","fr":"Sélection numérique"}},
    {"type":"row","source":"deals","title":{"en":"Deals","am":"ቅናሾች","om":"Gatii hir''ifame","ar":"عروض","fr":"Bonnes affaires"}}
  ]'
);

create table public.site_design_versions (
  id        bigint generated always as identity primary key,
  saved_at  timestamptz not null default now(),
  saved_by  uuid references auth.users (id) on delete set null,
  note      text,
  data      jsonb not null
);

alter table public.site_design enable row level security;
alter table public.site_design_versions enable row level security;
create policy "Anyone reads the site design" on public.site_design for select to anon, authenticated using (true);
create policy "Designers read design history" on public.site_design_versions for select to authenticated using (private.is_designer());
revoke all on public.site_design, public.site_design_versions from anon, authenticated;
grant select on public.site_design to anon, authenticated;
grant select on public.site_design_versions to authenticated;

create function private.valid_color(c text) returns boolean
language sql immutable set search_path = '' as $$ select c ~ '^#[0-9a-fA-F]{6}$' $$;
revoke all on function private.valid_color(text) from public, anon;

-- Saves the whole design at once (the old one goes to the history first)
create function public.designer_save_design(new_theme jsonb, new_logo_path text, new_announcement jsonb, new_menu jsonb,
                                            new_footer jsonb, new_home jsonb, reason text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  why text;
  cur public.site_design;
  ver bigint;
begin
  if not private.is_designer() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if not (private.valid_color(new_theme->>'brand') and private.valid_color(new_theme->>'accent')
          and private.valid_color(new_theme->>'background') and private.valid_color(new_theme->>'text'))
     or coalesce(new_theme->>'radius', '') not in ('rounded', 'soft', 'square')
     or coalesce(new_theme->>'font', '') not in ('inter', 'system', 'noto')
     or jsonb_typeof(new_menu) <> 'array' or jsonb_array_length(new_menu) > 12
     or jsonb_typeof(new_footer) <> 'array' or jsonb_array_length(new_footer) > 5
     or jsonb_typeof(new_home) <> 'array' or jsonb_array_length(new_home) > 15
     or jsonb_typeof(new_announcement) <> 'object'
     or (new_logo_path is not null and new_logo_path !~ '^logo/[A-Za-z0-9._-]{1,80}$') then
    raise exception 'INVALID_DESIGN' using errcode = 'check_violation';
  end if;
  select * into cur from public.site_design for update;
  insert into public.site_design_versions (saved_by, note, data)
  values (auth.uid(), why, jsonb_build_object('theme', cur.theme, 'logo_path', cur.logo_path, 'announcement', cur.announcement,
                                              'menu', cur.menu, 'footer', cur.footer, 'home', cur.home))
  returning id into ver;
  update public.site_design
     set theme = new_theme, logo_path = new_logo_path, announcement = new_announcement, menu = new_menu,
         footer = new_footer, home = new_home, updated_at = now(), updated_by = auth.uid() where id;
  -- keep the last 50 versions
  delete from public.site_design_versions where id not in (select id from public.site_design_versions order by id desc limit 50);
  perform private.log_admin_action('design.save', 'settings', null, 'Site design', why);
  return ver;
end;
$$;

-- Undo: put an earlier version back (the current one is kept in the history too)
create function public.designer_restore_design(version_id bigint, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v jsonb;
begin
  if not private.is_designer() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  select data into v from public.site_design_versions where id = version_id;
  if v is null then raise exception 'VERSION_NOT_FOUND' using errcode = 'no_data_found'; end if;
  perform public.designer_save_design(v->'theme', v->>'logo_path', v->'announcement', v->'menu', v->'footer', v->'home',
                                      coalesce(nullif(trim(reason), ''), 'Restore') || ' (restored version ' || version_id || ')');
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Slides made by designers
-- ---------------------------------------------------------------------
create table public.home_slides (
  id          uuid primary key default gen_random_uuid(),
  image_path  text not null check (image_path ~ '^slides/[A-Za-z0-9._-]{1,80}$'),
  link        text check (char_length(link) <= 300 and ((link ~ '^/[^\s]*$' and link !~ '^//') or link ~ '^https://[^\s]+$')),
  alt         jsonb not null default '{}' check (jsonb_typeof(alt) = 'object'),
  sort        integer not null default 0,
  active      boolean not null default true,
  starts_at   timestamptz,
  ends_at     timestamptz,
  created_at  timestamptz not null default now()
);
alter table public.home_slides enable row level security;
create policy "Anyone sees live slides" on public.home_slides for select to anon, authenticated
  using (active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now()));
create policy "Designers see all slides" on public.home_slides for select to authenticated using (private.is_designer());
revoke all on public.home_slides from anon, authenticated;
grant select on public.home_slides to anon, authenticated;

create function public.designer_save_slide(target uuid, new_image_path text, new_link text, new_alt jsonb, new_sort integer,
                                           is_active boolean, new_starts timestamptz, new_ends timestamptz)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare out_id uuid;
begin
  if not private.is_designer() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  if new_ends is not null and new_starts is not null and new_ends <= new_starts then raise exception 'INVALID_DATES' using errcode = 'check_violation'; end if;
  if target is null then
    insert into public.home_slides (image_path, link, alt, sort, active, starts_at, ends_at)
    values (new_image_path, nullif(trim(new_link), ''), coalesce(new_alt, '{}'), coalesce(new_sort, 0), is_active, new_starts, new_ends)
    returning id into out_id;
  else
    update public.home_slides
       set image_path = new_image_path, link = nullif(trim(new_link), ''), alt = coalesce(new_alt, '{}'), sort = coalesce(new_sort, 0),
           active = is_active, starts_at = new_starts, ends_at = new_ends
     where id = target returning id into out_id;
    if out_id is null then raise exception 'SLIDE_NOT_FOUND' using errcode = 'no_data_found'; end if;
  end if;
  return out_id;
exception when check_violation then
  raise exception 'INVALID_SLIDE' using errcode = 'check_violation';
end;
$$;

create function public.designer_delete_slide(target uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare p text;
begin
  if not private.is_designer() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  delete from public.home_slides where id = target returning image_path into p;
  return p;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Banner ads bought by sellers
-- ---------------------------------------------------------------------
create table public.banner_settings (
  id                  boolean primary key default true check (id),
  enabled             boolean not null default true,
  price_per_day_minor bigint not null default 50000 check (price_per_day_minor between 0 and 100000000),
  max_days            integer not null default 30 check (max_days between 1 and 365),
  max_live            integer not null default 6 check (max_live between 1 and 20)
);
insert into public.banner_settings default values;
alter table public.banner_settings enable row level security;
create policy "Anyone reads banner prices" on public.banner_settings for select to anon, authenticated using (true);
revoke all on public.banner_settings from anon, authenticated;
grant select on public.banner_settings to anon, authenticated;

create table public.banner_ads (
  id               uuid primary key default gen_random_uuid(),
  store_id         uuid not null references public.stores (id) on delete cascade,
  owner_id         uuid not null references auth.users (id) on delete cascade,
  image_path       text not null,
  link_path        text not null check (link_path ~ '^/store/[a-z0-9-]+(/[a-z0-9-]+)?$'),
  days             integer not null check (days between 1 and 365),
  price_minor      bigint not null check (price_minor >= 0),
  status           text not null default 'pending' check (status in ('pending', 'active', 'ended', 'rejected', 'cancelled')),
  pay_method       text check (char_length(pay_method) <= 40),
  pay_reference    text check (char_length(pay_reference) <= 80),
  pay_reported_at  timestamptz,
  paid_at          timestamptz,
  approved_at      timestamptz,
  review_note      text check (char_length(review_note) <= 500),
  starts_at        timestamptz,
  ends_at          timestamptz,
  created_at       timestamptz not null default now(),
  check (image_path like owner_id::text || '/banners/%')
);
create index banner_ads_live_idx on public.banner_ads (ends_at) where status = 'active';
alter table public.banner_ads enable row level security;
create policy "Anyone sees running banners" on public.banner_ads for select to anon, authenticated
  using (status = 'active' and ends_at > now());
create policy "Sellers see their own banners" on public.banner_ads for select to authenticated using (owner_id = (select auth.uid()));
create policy "Staff see all banners" on public.banner_ads for select to authenticated using (private.is_moderator() or private.is_designer());
revoke all on public.banner_ads from anon, authenticated;
grant select on public.banner_ads to anon, authenticated;

-- Live when paid AND approved
create function private.start_banner_if_ready(target uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare b public.banner_ads;
begin
  select * into b from public.banner_ads where id = target for update;
  if b.status = 'pending' and b.paid_at is not null and b.approved_at is not null then
    update public.banner_ads set status = 'active', starts_at = now(), ends_at = now() + make_interval(days => b.days) where id = b.id;
    perform private.notify(b.owner_id, 'banner_live', '📣 Your banner is live',
      'It shows in the home page slideshow for ' || b.days || ' day' || case when b.days = 1 then '' else 's' end || '.', '/seller/banners');
  end if;
end;
$$;

revoke all on function private.start_banner_if_ready(uuid) from public, anon, authenticated;

create function public.seller_create_banner(new_image_path text, new_link_path text, new_days integer)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me  uuid := auth.uid();
  st  record;
  s   public.banner_settings;
  new_id uuid;
begin
  if me is null or private.is_suspended(me) then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.banner_settings;
  if not s.enabled then raise exception 'BANNERS_OFF' using errcode = 'check_violation'; end if;
  select id, slug into st from public.stores where owner_id = me and status = 'active';
  if not found then raise exception 'STORE_NOT_FOUND' using errcode = 'no_data_found'; end if;
  if new_days is null or new_days < 1 or new_days > s.max_days then raise exception 'INVALID_DAYS' using errcode = 'check_violation'; end if;
  if new_image_path is null or new_image_path not like me::text || '/banners/%' then raise exception 'INVALID_PATH' using errcode = 'check_violation'; end if;
  -- The banner may only point at your own store or one of your active listings
  if new_link_path <> '/store/' || st.slug
     and not exists (select 1 from public.listings l where l.store_id = st.id and l.status = 'active' and new_link_path = '/store/' || st.slug || '/' || l.slug) then
    raise exception 'INVALID_LINK' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.banner_ads where owner_id = me and status = 'pending') >= 3 then raise exception 'TOO_MANY' using errcode = 'check_violation'; end if;
  insert into public.banner_ads (store_id, owner_id, image_path, link_path, days, price_minor)
  values (st.id, me, new_image_path, new_link_path, new_days, s.price_per_day_minor * new_days)
  returning id into new_id;
  return new_id;
end;
$$;

create function public.seller_report_banner_payment(target uuid, method text, reference text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare ref text := nullif(trim(coalesce(reference, '')), '');
begin
  if ref is null or char_length(ref) > 80 or coalesce(trim(method), '') = '' then raise exception 'REFERENCE_REQUIRED' using errcode = 'check_violation'; end if;
  update public.banner_ads set pay_method = left(trim(method), 40), pay_reference = ref, pay_reported_at = now()
   where id = target and owner_id = auth.uid() and status = 'pending' and paid_at is null;
  if not found then raise exception 'BANNER_NOT_FOUND' using errcode = 'no_data_found'; end if;
end;
$$;

-- Cancel before it is paid; returns the picture to delete
create function public.seller_cancel_banner(target uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare p text;
begin
  update public.banner_ads set status = 'cancelled'
   where id = target and owner_id = auth.uid() and status = 'pending' and paid_at is null
  returning image_path into p;
  if p is null then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  return p;
end;
$$;

create function public.admin_confirm_banner_payment(target uuid, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text; b public.banner_ads;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  update public.banner_ads set paid_at = now() where id = target and status = 'pending' and paid_at is null returning * into b;
  if b.id is null then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  perform private.log_admin_action('banner.paid', 'promotion', b.id, b.link_path, why, jsonb_build_object('amount_minor', b.price_minor));
  perform private.notify(b.owner_id, 'banner_paid', 'Banner payment received',
    case when b.approved_at is null then 'We received your payment. The banner starts as soon as its picture is approved.' else 'We received your payment.' end, '/seller/banners');
  perform private.start_banner_if_ready(b.id);
end;
$$;

-- Designer or moderator checks the picture
create function public.staff_review_banner(target uuid, approve boolean, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text; b public.banner_ads;
begin
  if not (private.is_designer() or private.is_moderator()) then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  select * into b from public.banner_ads where id = target and status = 'pending' and approved_at is null for update;
  if not found then raise exception 'NOT_NOW' using errcode = 'check_violation'; end if;
  if approve then
    update public.banner_ads set approved_at = now(), review_note = why where id = b.id;
    perform private.start_banner_if_ready(b.id);
    if b.paid_at is null then
      perform private.notify(b.owner_id, 'banner_approved', 'Banner picture approved',
        'Your banner was approved. It starts as soon as your payment is confirmed.', '/seller/banners');
    end if;
  else
    update public.banner_ads set status = 'rejected', review_note = why where id = b.id;
    perform private.notify(b.owner_id, 'banner_rejected', 'Banner not approved',
      why || case when b.paid_at is not null then ' — Marzeneb will refund your payment.' else '' end, '/seller/banners');
  end if;
  perform private.log_admin_action(case when approve then 'banner.approve' else 'banner.reject' end, 'promotion', b.id, b.link_path, why);
end;
$$;

create function public.admin_update_banner_settings(is_enabled boolean, price_per_day bigint, max_days_allowed integer, max_live_banners integer, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text;
begin
  if not private.is_admin() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  update public.banner_settings set enabled = is_enabled, price_per_day_minor = price_per_day, max_days = max_days_allowed, max_live = max_live_banners where id;
  perform private.log_admin_action('banner.settings', 'settings', null, 'Banner ads', why);
exception when check_violation then
  raise exception 'INVALID_SETTING' using errcode = 'check_violation';
end;
$$;

-- Running banners for the slideshow (mark finished ones as ended on the way)
create function public.live_banners()
returns table (id uuid, image_path text, link_path text, store_name text)
language plpgsql security definer set search_path = ''
as $$
begin
  update public.banner_ads set status = 'ended' where status = 'active' and ends_at <= now();
  return query
  select b.id, b.image_path, b.link_path, s.name
    from public.banner_ads b join public.stores s on s.id = b.store_id
   where b.status = 'active' and b.ends_at > now() and s.status = 'active'
   order by b.starts_at
   limit (select max_live from public.banner_settings);
end;
$$;

-- ---------------------------------------------------------------------
-- 6. "Popular": sales in the last 30 days count most, then views, then reviews
-- ---------------------------------------------------------------------
create function public.popular_listing_ids(dept text default null, category_ids integer[] default null, how_many integer default 12)
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  with recent_sales as (
    select oi.listing_id, sum(oi.quantity) as units
      from public.order_items oi join public.seller_orders so on so.id = oi.seller_order_id
     where so.created_at > now() - interval '30 days' and so.status in ('paid', 'processing', 'shipped', 'delivered', 'completed')
     group by oi.listing_id
  ),
  recent_views as (
    select listing_id, count(*) as views from public.page_views
     where at > now() - interval '30 days' and listing_id is not null group by listing_id
  )
  select l.id
    from public.listings l
    join public.stores s on s.id = l.store_id and s.status = 'active'
    left join recent_sales rs on rs.listing_id = l.id
    left join recent_views rv on rv.listing_id = l.id
   where l.status = 'active'
     and (dept is null or l.department::text = dept)
     and (category_ids is null or l.category_id = any (category_ids))
   order by coalesce(rs.units, 0) * 10 + coalesce(rv.views, 0) + l.review_count * 3 desc, l.created_at desc
   limit least(greatest(coalesce(how_many, 12), 1), 48);
$$;

revoke all on function public.popular_listing_ids(text, integer[], integer) from public;
grant execute on function public.popular_listing_ids(text, integer[], integer) to anon, authenticated;
revoke all on function public.live_banners() from public;
grant execute on function public.live_banners() to anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'public.designer_save_design(jsonb, text, jsonb, jsonb, jsonb, jsonb, text)', 'public.designer_restore_design(bigint, text)',
    'public.designer_save_slide(uuid, text, text, jsonb, integer, boolean, timestamptz, timestamptz)', 'public.designer_delete_slide(uuid)',
    'public.seller_create_banner(text, text, integer)', 'public.seller_report_banner_payment(uuid, text, text)', 'public.seller_cancel_banner(uuid)',
    'public.admin_confirm_banner_payment(uuid, text)', 'public.staff_review_banner(uuid, boolean, text)',
    'public.admin_update_banner_settings(boolean, bigint, integer, integer, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
