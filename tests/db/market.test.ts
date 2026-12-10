// LOCAL / GLOBAL MARKET — mode, countries, rates
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

type Info = { mode: string; open_countries: string[]; live_gateways: string[]; rates: Record<string, number> };
const info = async () => (await t.as<Info>(null, `select * from public.market_info()`))[0];

describe("market mode", () => {
  it("starts local with Ethiopia open", async () => {
    const i = await info();
    expect(i.mode).toBe("local");
    expect(i.open_countries).toEqual(["ET"]);
    expect(i.live_gateways).toEqual([]);
  });

  it("only the admin changes it, with a reason", async () => {
    await expect(t.as(U.moderator, `select public.admin_set_market_mode('global', 'Opening to the world')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.admin, `select public.admin_set_market_mode('global', 'go')`)).rejects.toThrow(/REASON_REQUIRED/);
    await t.as(U.admin, `select public.admin_set_market_mode('global', 'Opening to the world')`);
    expect((await info()).mode).toBe("global");
  });

  it("countries switch on and off; Ethiopia stays on", async () => {
    await t.as(U.admin, `select public.admin_set_country('ke', true, 'Kenya launch test')`);
    await t.as(U.admin, `select public.admin_set_country('US', true, 'US launch test')`);
    await t.as(U.admin, `select public.admin_set_country('US', false, 'Not ready for the US')`);
    expect((await info()).open_countries).toEqual(["ET", "KE"]);
    await expect(t.as(U.admin, `select public.admin_set_country('ET', false, 'Turning off home')`)).rejects.toThrow(/ETHIOPIA_ALWAYS_ON/);
    await expect(t.as(U.admin, `select public.admin_set_country('XYZ', true, 'Bad country code')`)).rejects.toThrow(/INVALID_COUNTRY/);
  });

  it("rates are typed by the admin", async () => {
    await t.as(U.admin, `select public.admin_set_rate('usd', 155.5, 'Bank rate today')`);
    await t.as(U.admin, `select public.admin_set_rate('KES', 1.2, 'Bank rate today')`);
    await t.as(U.admin, `select public.admin_set_rate('KES', null, 'Remove Kenyan shilling')`);
    expect(Object.fromEntries(Object.entries((await info()).rates).map(([k, v]) => [k, Number(v)]))).toEqual({ USD: 155.5 });
    await expect(t.as(U.admin, `select public.admin_set_rate('ETB', 1, 'Birr to birr')`)).rejects.toThrow(/INVALID_CURRENCY/);
    await expect(t.as(U.admin, `select public.admin_set_rate('USD', -1, 'Negative rate test')`)).rejects.toThrow(/INVALID_RATE/);
  });

  it("only live, switched-on gateways count", async () => {
    await t.admin(`update public.payment_gateways set enabled = true, mode = 'test' where name = 'chapa'`);
    expect((await info()).live_gateways).toEqual([]);
    await t.admin(`update public.payment_gateways set mode = 'live' where name = 'chapa'`);
    expect((await info()).live_gateways).toEqual(["chapa"]);
  });

  it("tables are private; orders remember the buyer's country once", async () => {
    await expect(t.as(U.buyer, `select * from public.market_countries`)).rejects.toThrow(/permission denied/);
    const o = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    await t.as(U.other, `select public.set_order_country('${o.order_id}', 'KE')`);
    await t.as(U.buyer, `select public.set_order_country('${o.order_id}', 'ke')`);
    await t.as(U.buyer, `select public.set_order_country('${o.order_id}', 'US')`);
    expect((await t.admin<{ c: string }>(`select buyer_country c from public.orders where id = '${o.order_id}'`))[0].c).toBe("KE");
  });
});
