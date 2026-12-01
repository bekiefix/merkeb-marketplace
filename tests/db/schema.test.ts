// GENERAL DATABASE SAFETY RULES — checked for EVERY table and function,
// so a new migration that forgets one of them makes this test fail.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

describe("database setup", () => {
  it("every table in public and private has row-level security switched on", async () => {
    const rows = await t.admin<{ name: string }>(`
      select n.nspname || '.' || c.relname as name
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname in ('public', 'private') and not c.relrowsecurity`);
    expect(rows.map((r) => r.name)).toEqual([]);
  });

  it("every SECURITY DEFINER function fixes its search_path (stops hijacking)", async () => {
    const rows = await t.admin<{ name: string }>(`
      select n.nspname || '.' || p.proname as name
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where p.prosecdef and n.nspname in ('public', 'private')
        and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%')`);
    expect(rows.map((r) => r.name)).toEqual([]);
  });

  it("anonymous visitors can't use the private schema at all", async () => {
    const [r] = await t.admin<{ ok: boolean }>(`select has_schema_privilege('anon', 'private', 'usage') as ok`);
    expect(r.ok).toBe(false);
  });

  it("signed-in users can only use private read-only checks, never functions that change data", async () => {
    // e.g. private.issue_refund, private.notify, private.log_admin_action must stay locked
    const rows = await t.admin<{ name: string }>(`
      select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'private' and p.provolatile = 'v' and p.prorettype <> 'trigger'::regtype
        and has_function_privilege('authenticated', p.oid, 'execute')`);
    expect(rows.map((r) => r.name)).toEqual([]);
    const locked = await t.admin<{ name: string }>(`
      select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'private' and p.proname in ('issue_refund', 'notify', 'log_admin_action')
        and not has_function_privilege('authenticated', p.oid, 'execute')`);
    expect(locked.map((r) => r.name).sort()).toEqual(["issue_refund", "log_admin_action", "notify"]);
  });

  it("anonymous visitors can't change any table directly", async () => {
    const rows = await t.admin<{ name: string }>(`
      select table_name || ' ' || privilege_type as name from information_schema.role_table_grants
      where grantee = 'anon' and table_schema = 'public' and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')`);
    expect(rows.map((r) => r.name)).toEqual([]);
  });

  it("nobody signed in can write money tables directly (only through checked functions)", async () => {
    const money = ["orders", "seller_orders", "order_items", "payments", "payment_events", "refunds", "vouchers", "coupon_redemptions", "admin_audit_log"];
    const rows = await t.admin<{ name: string }>(`
      select table_name || ' ' || privilege_type as name from information_schema.role_table_grants
      where grantee = 'authenticated' and table_schema = 'public'
        and table_name = any(array[${money.map((m) => `'${m}'`).join(",")}])
        and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')`);
    expect(rows.map((r) => r.name)).toEqual([]);
  });
});
