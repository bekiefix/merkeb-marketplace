-- =====================================================================
-- MARZENEB — Migration 0039: Watch page layout (set by the Designer)
-- Run in Supabase → SQL Editor, after 0038. Safe to run again.
--
-- The Designer chooses the order of the parts under each video (Buy now
-- items, social icons, store, title, caption), hides parts, places the
-- like/share/views buttons, the Buy button text and colour, the size of the
-- Buy items and how dark the shade over the video is.
-- =====================================================================

alter table public.site_design add column if not exists watch jsonb not null
  default '{"order":["buy","social","store","title","caption"],"hidden":[],"actions":"side","buyColor":"gold","buyLabel":{},"itemSize":"chips","overlay":"medium"}'
  check (jsonb_typeof(watch) = 'object' and pg_column_size(watch) < 4000);

-- History snapshots now include the Watch layout
create or replace function public.designer_save_design(new_theme jsonb, new_logo_path text, new_announcement jsonb, new_menu jsonb,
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
                                              'menu', cur.menu, 'footer', cur.footer, 'home', cur.home, 'watch', cur.watch))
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


create or replace function public.designer_restore_design(version_id bigint, reason text)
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
  if v ? 'watch' then update public.site_design set watch = v->'watch' where id; end if;
end;
$$;

-- Saves only the Watch layout (the whole design goes to the history first)
create or replace function public.designer_save_watch(new_watch jsonb, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text; cur public.site_design;
begin
  if not private.is_designer() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  if jsonb_typeof(new_watch) <> 'object' or pg_column_size(new_watch) >= 4000
     or jsonb_typeof(new_watch->'order') <> 'array'
     or coalesce(new_watch->>'actions', '') not in ('side', 'bottom', 'hidden')
     or coalesce(new_watch->>'buyColor', '') not in ('gold', 'red', 'green', 'brand', 'white')
     or coalesce(new_watch->>'itemSize', '') not in ('chips', 'cards')
     or coalesce(new_watch->>'overlay', '') not in ('light', 'medium', 'dark')
     or exists (select 1 from jsonb_array_elements_text(new_watch->'order') p where p not in ('buy', 'social', 'store', 'title', 'caption')) then
    raise exception 'INVALID_DESIGN' using errcode = 'check_violation';
  end if;
  select * into cur from public.site_design for update;
  insert into public.site_design_versions (saved_by, note, data)
  values (auth.uid(), why, jsonb_build_object('theme', cur.theme, 'logo_path', cur.logo_path, 'announcement', cur.announcement,
                                              'menu', cur.menu, 'footer', cur.footer, 'home', cur.home, 'watch', cur.watch));
  update public.site_design set watch = new_watch, updated_at = now(), updated_by = auth.uid() where id;
  delete from public.site_design_versions where id not in (select id from public.site_design_versions order by id desc limit 50);
  perform private.log_admin_action('design.watch', 'settings', null, 'Watch page layout', why);
end;
$$;
revoke all on function public.designer_save_watch(jsonb, text) from public, anon;
grant execute on function public.designer_save_watch(jsonb, text) to authenticated;
