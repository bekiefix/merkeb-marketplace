// AI ASSISTANT: settings, daily limits, monthly budget, server-only counters.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, U, type TestDb } from "./harness";

let t: TestDb;
const SECRET = "test-server-secret-0123456789-abcdefghijklmnop";
const VISITOR = "a1b2c3d4e5f6a7b8";

type Check = { allowed: boolean; reason?: string; remaining?: number; model?: string; knowledge?: string };
const check = async (who: string, signedIn = false, secret = SECRET) =>
  (await t.as<{ c: Check }>(null, `select public.assistant_check('${secret}', '${who}', ${signedIn}) as c`))[0].c;

beforeAll(async () => {
  t = await createTestDatabase();
  await t.admin(`select private.set_payment_server_secret('${SECRET}')`);
});

describe("assistant", () => {
  it("is off until an admin turns it on, and ships with a guide", async () => {
    expect((await t.as<{ e: boolean }>(null, `select public.assistant_enabled() as e`))[0].e).toBe(false);
    expect(await check(VISITOR)).toEqual({ allowed: false, reason: "off" });
    const [s] = await t.as<{ knowledge: string }>(U.admin, `select knowledge from public.assistant_settings`);
    expect(s.knowledge).toContain("Becoming a courier");
    expect(await t.as(U.moderator, `select * from public.assistant_settings`)).toEqual([]);
  });

  it("only admins change settings, with a reason", async () => {
    await expect(t.as(U.moderator, `select public.admin_update_assistant(true, 'claude-haiku-5-5', 2, 3, 100, 1, 5, 'Guide', 'Turn on')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.admin, `select public.admin_update_assistant(true, 'gpt-4', 2, 3, 100, 1, 5, 'Guide', 'Turn on')`)).rejects.toThrow(/INVALID_SETTING/);
    await t.as(U.admin, `select public.admin_update_assistant(true, 'claude-haiku-5-5', 2, 3, 100, 1, 5, 'Our guide', 'Turn on for launch')`);
    expect((await t.as<{ e: boolean }>(null, `select public.assistant_enabled() as e`))[0].e).toBe(true);
  });

  it("the server secret is required; visitors and users have daily limits", async () => {
    await expect(check(VISITOR, false, "wrong-secret-wrong-secret-wrong-secret")).rejects.toThrow(/NOT_ALLOWED/);
    expect(await check(VISITOR)).toMatchObject({ allowed: true, remaining: 1, model: "claude-haiku-5-5", knowledge: "Our guide" });
    expect((await check(VISITOR)).allowed).toBe(true);
    expect(await check(VISITOR)).toMatchObject({ allowed: false, reason: "limit" });
    expect(await check(VISITOR)).toMatchObject({ allowed: false, reason: "limit" }); // refused questions aren't counted twice
    for (let i = 0; i < 3; i++) expect((await check(U.buyer, true)).allowed).toBe(true);
    expect(await check(U.buyer, true)).toMatchObject({ allowed: false, reason: "limit" });
  });

  it("stops for everyone when the monthly budget is used", async () => {
    await expect(t.as(null, `select public.assistant_record('nope-nope-nope-nope-nope-nope-nope', 10, 10)`)).rejects.toThrow(/NOT_ALLOWED/);
    // 100 cents budget = 1,000,000 micro-dollars; 150k output tokens × $5/MTok = $0.75
    await t.as(null, `select public.assistant_record('${SECRET}', 1000, 150000)`);
    const [u] = await t.as<{ questions: number; cost_microusd: string }>(U.admin, `select questions, cost_microusd from public.assistant_usage`);
    expect([u.questions, Number(u.cost_microusd)]).toEqual([1, 751000]);
    expect((await check("ffffffffffffffff")).allowed).toBe(true);
    await t.as(null, `select public.assistant_record('${SECRET}', 0, 60000)`); // +$0.30 → over $1
    expect(await check("eeeeeeeeeeeeeeee")).toMatchObject({ allowed: false, reason: "budget" });
  });
});
