-- =====================================================================
-- MERKEB — DEVELOPMENT TEST USERS (synthetic data only)
-- Run in Supabase → SQL Editor AFTER creating these 3 users in
-- Authentication → Users → Add user (tick "Auto Confirm User"):
--
--   buyer1@test.merkeb.local
--   seller1@test.merkeb.local
--   admin1@test.merkeb.local
--
-- Safe to run more than once.
-- =====================================================================

-- 1. Give each test profile a name, language and mode
update public.profiles p
set display_name       = v.display_name,
    preferred_language = v.lang,
    active_mode        = v.mode,
    adult_confirmed_at = coalesce(p.adult_confirmed_at, now())
from auth.users u
join (values
  ('buyer1@test.merkeb.local',  'Test Buyer',  'am', 'buyer'),
  ('seller1@test.merkeb.local', 'Test Seller', 'en', 'seller'),
  ('admin1@test.merkeb.local',  'Test Admin',  'en', 'buyer')
) as v(email, display_name, lang, mode) on u.email = v.email
where p.id = u.id;

-- 2. Make admin1 an admin (the ONLY way to grant staff roles)
insert into public.user_roles (user_id, role)
select id, 'admin' from auth.users where email = 'admin1@test.merkeb.local'
on conflict (user_id, role) do nothing;

-- 3. Show the result
select u.email, p.display_name, p.preferred_language, p.active_mode,
       coalesce(string_agg(r.role::text, ', '), '—') as staff_roles
from auth.users u
join public.profiles p on p.id = u.id
left join public.user_roles r on r.user_id = u.id
where u.email like '%@test.merkeb.local'
group by u.email, p.display_name, p.preferred_language, p.active_mode
order by u.email;
