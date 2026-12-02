-- =============================================================================
-- 0022 — Sign in with Google
-- -----------------------------------------------------------------------------
-- Google accounts arrive without our sign-up form, so:
-- 1. The profile name falls back to the name Google sends (full_name / name).
-- 2. confirm_adult(): the person confirms "I am 18 or older" on the welcome page.
-- 3. claim_referral(): a brand-new Google account can still be linked to the
--    friend who invited them (the invite code is kept in a cookie).
-- =============================================================================

-- 1. Name from Google -----------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  lang text := coalesce(meta ->> 'preferred_language', 'en');
begin
  if lang not in ('en', 'am', 'om', 'ar', 'fr') then
    lang := 'en';
  end if;

  insert into public.profiles (id, display_name, preferred_language, adult_confirmed_at)
  values (
    new.id,
    nullif(left(trim(coalesce(meta ->> 'display_name', meta ->> 'full_name', meta ->> 'name', '')), 80), ''),
    lang,
    case when (meta ->> 'adult_confirmed') = 'true' then now() end
  );
  return new;
end;
$$;
revoke all on function private.handle_new_user() from public, anon, authenticated;

-- Shared: "Abebe Kebede" → "Abebe K."
create or replace function private.short_name(full_name text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  nm text := btrim(coalesce(full_name, ''));
  short text := nullif(split_part(nm, ' ', 1), '');
begin
  if short is not null and split_part(nm, ' ', 2) <> '' then
    short := short || ' ' || left(split_part(nm, ' ', 2), 1) || '.';
  end if;
  return left(coalesce(short, 'New member'), 40);
end;
$$;

create or replace function private.record_referral()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta     jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  code     text := upper(btrim(coalesce(meta ->> 'referral_code', '')));
  inviter  uuid;
begin
  if code !~ '^[A-Z0-9]{8}$' then return new; end if;
  select id into inviter from public.profiles where referral_code = code;
  if inviter is null or inviter = new.id then return new; end if;

  insert into public.referrals (referrer_id, referred_id, referred_name)
  values (inviter, new.id, private.short_name(coalesce(meta ->> 'display_name', meta ->> 'full_name', meta ->> 'name')))
  on conflict (referred_id) do nothing;
  return new;
exception when others then
  return new;   -- never block a sign-up because of a referral problem
end;
$$;
revoke all on function private.record_referral() from public, anon, authenticated;

-- 2. "I am 18 or older" ------------------------------------------------------------
create or replace function public.confirm_adult()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'NOT_SIGNED_IN';
  end if;
  update public.profiles
  set adult_confirmed_at = now()
  where id = auth.uid() and adult_confirmed_at is null;
end;
$$;
revoke all on function public.confirm_adult() from public, anon;
grant execute on function public.confirm_adult() to authenticated;

-- 3. Invite code for a NEW Google account ------------------------------------------
-- Only within 1 hour of creating the account, only once, never your own code.
create or replace function public.claim_referral(invite_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me       uuid := auth.uid();
  code     text := upper(btrim(coalesce(invite_code, '')));
  inviter  uuid;
  created  timestamptz;
  nm       text;
begin
  if me is null or code !~ '^[A-Z0-9]{8}$' then return false; end if;

  select u.created_at into created from auth.users u where u.id = me;
  if created is null or created < now() - interval '1 hour' then return false; end if;

  select id into inviter from public.profiles where referral_code = code;
  if inviter is null or inviter = me then return false; end if;

  select display_name into nm from public.profiles where id = me;
  insert into public.referrals (referrer_id, referred_id, referred_name)
  values (inviter, me, private.short_name(nm))
  on conflict (referred_id) do nothing;
  return found;
end;
$$;
revoke all on function public.claim_referral(text) from public, anon;
grant execute on function public.claim_referral(text) to authenticated;
