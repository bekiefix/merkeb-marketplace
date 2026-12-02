// GOOGLE SIGN-IN — new Google accounts get a name, confirm 18+ themselves,
// and can be linked to the friend who invited them (only when brand new).
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, U, type TestDb } from "./harness";

const G1 = "60000000-0000-0000-0000-000000000001";
const G2 = "60000000-0000-0000-0000-000000000002";
const OLD = "60000000-0000-0000-0000-000000000003";

let t: TestDb;
let inviteCode = "";
beforeAll(async () => {
  t = await createTestDatabase();
  // What Supabase stores for Google accounts: full_name / name, no display_name, no 18+ flag
  await t.admin(`
    insert into auth.users (id, email, raw_user_meta_data) values
      ('${G1}', 'g1@test.local', '{"full_name": "Hana Tesfaye", "name": "Hana Tesfaye", "avatar_url": "https://x"}'),
      ('${G2}', 'g2@test.local', '{"name": "Dawit Alemu"}')`);
  await t.admin(`
    insert into auth.users (id, email, raw_user_meta_data, created_at) values
      ('${OLD}', 'old@test.local', '{"name": "Old Account"}', now() - interval '2 days');`);
  [{ code: inviteCode }] = await t.admin<{ code: string }>(`select referral_code as code from public.profiles where id = '${U.seller}'`);
});

describe("Google accounts", () => {
  it("get their profile name from Google", async () => {
    const rows = await t.admin<{ id: string; display_name: string }>(`select id, display_name from public.profiles where id in ('${G1}', '${G2}') order by id`);
    expect(rows.map((r) => r.display_name)).toEqual(["Hana Tesfaye", "Dawit Alemu"]);
  });

  it("start without the 18+ confirmation, and can confirm it only for themselves", async () => {
    const before = await t.admin<{ v: string | null }>(`select adult_confirmed_at v from public.profiles where id = '${G1}'`);
    expect(before[0].v).toBeNull();
    await t.as(G1, `select public.confirm_adult()`);
    const after = await t.admin<{ g1: string | null; g2: string | null }>(`
      select (select adult_confirmed_at from public.profiles where id = '${G1}') g1,
             (select adult_confirmed_at from public.profiles where id = '${G2}') g2`);
    expect(after[0].g1).not.toBeNull();
    expect(after[0].g2).toBeNull();
    await expect(t.as(null, `select public.confirm_adult()`)).rejects.toThrow();
  });

  it("can't set the 18+ date directly", async () => {
    await expect(t.as(G2, `update public.profiles set adult_confirmed_at = now() where id = '${G2}'`)).rejects.toThrow();
  });

  it("a brand-new account can claim an invite code once; old accounts and own codes can't", async () => {
    const claim = (who: string, code: string) => t.as<{ ok: boolean }>(who, `select public.claim_referral('${code}') as ok`).then((r) => r[0].ok);
    expect(await claim(G1, inviteCode)).toBe(true);
    expect(await claim(G1, inviteCode)).toBe(false); // already linked
    expect(await claim(OLD, inviteCode)).toBe(false); // account older than 1 hour
    const [{ own }] = await t.admin<{ own: string }>(`select referral_code own from public.profiles where id = '${G2}'`);
    expect(await claim(G2, own)).toBe(false); // own code
    expect(await claim(G2, "BAD-CODE")).toBe(false);
    const rows = await t.admin<{ referred_id: string; referred_name: string }>(`select referred_id, referred_name from public.referrals where referrer_id = '${U.seller}'`);
    expect(rows).toEqual([{ referred_id: G1, referred_name: "Hana T." }]);
  });
});
