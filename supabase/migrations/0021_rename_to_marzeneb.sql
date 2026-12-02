-- =============================================================================
-- 0021 — Rename the marketplace from "Merkeb" to "Marzeneb"
-- -----------------------------------------------------------------------------
-- 1. Every database function that writes the old name (notification titles,
--    messages in disputes, "Merkeb buyer", …) is rewritten with the new name.
--    The functions keep their security settings and permissions.
-- 2. New order numbers start with "MZ-" instead of "MK-".
--    Existing orders keep their MK- numbers (people may have written them down).
-- 3. Texts already saved (notifications, system messages, names) are updated.
-- Safe to run more than once.
-- =============================================================================

-- 1 + 2. Rewrite functions -----------------------------------------------------
do $$
declare
  f record;
  def text;
begin
  for f in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and p.prokind = 'f'
      and (p.prosrc like '%Merkeb%' or p.prosrc like '%''merkeb.%' or p.prosrc like '%''MK-''%')
  loop
    def := pg_get_functiondef(f.oid);
    def := replace(def, 'Merkeb', 'Marzeneb');
    -- internal setting names used between functions ('merkeb.actor', 'merkeb.note')
    def := replace(def, '''merkeb.', '''marzeneb.');
    def := replace(def, '''MK-''', '''MZ-''');
    execute def;
  end loop;
end $$;

-- 3. Texts already saved --------------------------------------------------------
update public.notifications
set title = replace(title, 'Merkeb', 'Marzeneb'),
    body  = replace(body, 'Merkeb', 'Marzeneb')
where title like '%Merkeb%' or body like '%Merkeb%';

-- only messages written by Marzeneb itself (system / staff), never people's own words
update public.dispute_messages
set body = replace(body, 'Merkeb', 'Marzeneb')
where author_role in ('system', 'staff') and body like '%Merkeb%';

update public.reviews set reviewer_name = 'Marzeneb buyer' where reviewer_name = 'Merkeb buyer';
update public.conversations set buyer_name = 'Marzeneb buyer' where buyer_name = 'Merkeb buyer';

-- Table descriptions (only seen by developers)
do $$
declare
  t record;
begin
  for t in
    select c.oid::regclass as tbl, d.description
    from pg_description d
    join pg_class c on c.oid = d.objoid and d.objsubid = 0
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private') and d.description like '%Merkeb%'
  loop
    execute format('comment on table %s is %L', t.tbl, replace(t.description, 'Merkeb', 'Marzeneb'));
  end loop;
end $$;

-- Check: nothing in the database code still says Merkeb
do $$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and (p.prosrc like '%Merkeb%' or p.prosrc like '%''merkeb.%')
  ) then
    raise exception 'Some functions still contain the old name';
  end if;
end $$;
