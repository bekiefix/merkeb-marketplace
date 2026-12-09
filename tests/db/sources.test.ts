// ORDER SOURCES (Facebook etc.)
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

describe("order sources", () => {
  it("the buyer tags their new order once; the seller sees orders by source", async () => {
    const { order_id: orderId } = await t.paidOrder(U.buyer, [[LISTING.phone, 1]]);
    await t.as(U.other, `select public.set_order_source('${orderId}', 'facebook')`); // not their order: ignored
    expect((await t.admin<{ source: string | null }>(`select source from public.orders where id = '${orderId}'`))[0].source).toBeNull();
    await t.as(U.buyer, `select public.set_order_source('${orderId}', 'Bad Value!')`); // ignored
    await t.as(U.buyer, `select public.set_order_source('${orderId}', 'facebook')`);
    await t.as(U.buyer, `select public.set_order_source('${orderId}', 'google')`); // only once
    expect((await t.admin<{ source: string }>(`select source from public.orders where id = '${orderId}'`))[0].source).toBe("facebook");
    const rows = await t.as<{ source: string; orders: string }>(U.seller, `select * from public.seller_orders_by_source(30)`);
    expect(rows.map((r) => [r.source, Number(r.orders)])).toEqual([["facebook", 1]]);
    expect(await t.as(U.other, `select * from public.seller_orders_by_source(30)`)).toEqual([]);
  });
});
