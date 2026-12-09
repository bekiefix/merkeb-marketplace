-- =====================================================================
-- MARZENEB — Migration 0043: Designer switch for "Continue with Facebook"
-- Run once in Supabase → SQL Editor, after 0042. Safe to run again.
--
-- The button shows only when BOTH are on:
--   1. Facebook is enabled in Supabase (Authentication → Providers), and
--   2. this switch is on (Admin → Site design → Sign-in buttons).
-- =====================================================================

alter table public.site_design add column if not exists facebook_login boolean not null default true;

create or replace function public.designer_set_facebook_login(turn_on boolean, reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare why text;
begin
  if not private.is_designer() then raise exception 'NOT_ALLOWED' using errcode = 'insufficient_privilege'; end if;
  why := private.require_reason(reason);
  update public.site_design set facebook_login = coalesce(turn_on, false), updated_at = now(), updated_by = auth.uid() where id;
  perform private.log_admin_action(case when turn_on then 'design.facebook_login_on' else 'design.facebook_login_off' end,
                                   'settings', null, 'Continue with Facebook', why);
end;
$$;
revoke all on function public.designer_set_facebook_login(boolean, text) from public, anon;
grant execute on function public.designer_set_facebook_login(boolean, text) to authenticated;
