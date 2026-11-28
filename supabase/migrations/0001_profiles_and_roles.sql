-- =====================================================================
-- MERKEB — Migration 0001: profiles and roles
-- Run once in Supabase → SQL Editor. Safe to read; every line commented.
--
-- What this creates:
--   1. public.profiles      — one private profile per user (auto-created)
--   2. public.user_roles    — staff roles (admin, support, moderator)
--   3. private.has_role()   — helper for future security rules
--
-- Security model:
--   • Everyone is a BUYER by default. Seller mode is a switch on the
--     profile (sellers get stores in Phase 4).
--   • Staff roles live in a separate table that users can READ for
--     themselves but can NEVER insert/change → nobody can make
--     themselves an admin from the website.
--   • Row-level security (RLS): a user can only see/edit their own row.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. A private schema for helper functions (NOT exposed to the Data API)
-- ---------------------------------------------------------------------
create schema if not exists private;

-- ---------------------------------------------------------------------
-- 1. Allowed values
-- ---------------------------------------------------------------------
create type public.staff_role as enum ('admin', 'support', 'moderator');

-- ---------------------------------------------------------------------
-- 2. PROFILES — one row per user account
-- ---------------------------------------------------------------------
create table public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  display_name        text check (char_length(display_name) between 1 and 80),
  phone               text check (phone ~ '^\+[1-9][0-9]{7,14}$'),      -- E.164, e.g. +251911234567
  preferred_language  text not null default 'en'
                        check (preferred_language in ('en', 'am', 'om', 'ar', 'fr')),
  country_code        char(2) not null default 'ET',
  active_mode         text not null default 'buyer'
                        check (active_mode in ('buyer', 'seller')),
  adult_confirmed_at  timestamptz,                                      -- set when user confirms 18+
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

comment on table public.profiles is 'Private profile for each Merkeb account. Public seller info lives in stores (Phase 4).';

-- ---------------------------------------------------------------------
-- 3. USER_ROLES — staff permissions (separate table = safer)
-- ---------------------------------------------------------------------
create table public.user_roles (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        public.staff_role not null,
  granted_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (user_id, role)
);

create index user_roles_user_id_idx on public.user_roles (user_id);

comment on table public.user_roles is 'Staff roles. Only changeable from the SQL editor / future admin tools, never by users themselves.';

-- ---------------------------------------------------------------------
-- 4. Keep updated_at current automatically
-- ---------------------------------------------------------------------
create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------
-- 5. Auto-create a profile when someone signs up
--    (reads optional sign-up data: display_name, preferred_language,
--     adult_confirmed = true)
-- ---------------------------------------------------------------------
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  lang text := coalesce(new.raw_user_meta_data ->> 'preferred_language', 'en');
begin
  if lang not in ('en', 'am', 'om', 'ar', 'fr') then
    lang := 'en';
  end if;

  insert into public.profiles (id, display_name, preferred_language, adult_confirmed_at)
  values (
    new.id,
    nullif(left(trim(new.raw_user_meta_data ->> 'display_name'), 80), ''),
    lang,
    case when (new.raw_user_meta_data ->> 'adult_confirmed') = 'true' then now() end
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------
-- 6. Helper for future security rules: does the CURRENT user have a role?
-- ---------------------------------------------------------------------
create function private.has_role(check_role public.staff_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = (select auth.uid()) and role = check_role
  );
$$;

-- ---------------------------------------------------------------------
-- 7. ROW-LEVEL SECURITY
-- ---------------------------------------------------------------------
alter table public.profiles   enable row level security;
alter table public.user_roles enable row level security;

-- Profiles: you can read and update ONLY your own row.
create policy "Users can view their own profile"
  on public.profiles for select
  to authenticated
  using (id = (select auth.uid()));

create policy "Users can update their own profile"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Roles: you can see your own roles; admins can see everyone's.
create policy "Users can view their own roles"
  on public.user_roles for select
  to authenticated
  using (user_id = (select auth.uid()) or private.has_role('admin'));

-- (No insert/update/delete policies on purpose → blocked for everyone
--  using the website. Roles are granted from the SQL editor.)

-- ---------------------------------------------------------------------
-- 8. EXPLICIT GRANTS (what the website is allowed to touch)
--    Start from zero, then allow only what is needed.
-- ---------------------------------------------------------------------
revoke all on public.profiles   from anon, authenticated;
revoke all on public.user_roles from anon, authenticated;

grant select on public.profiles to authenticated;
-- Users may change ONLY these columns (not id, created_at, adult_confirmed_at…)
grant update (display_name, phone, preferred_language, active_mode)
  on public.profiles to authenticated;

grant select on public.user_roles to authenticated;

-- Helper schema: usable inside security rules, not callable via the API.
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
revoke all on function private.has_role(public.staff_role) from public, anon;
grant execute on function private.has_role(public.staff_role) to authenticated;
revoke all on function private.handle_new_user() from public, anon, authenticated;
revoke all on function private.set_updated_at() from public, anon, authenticated;
