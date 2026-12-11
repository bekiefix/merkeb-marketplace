// SHOPPING AND PAYMENTS (Prompt 05 test list) — the same database functions
// the website and the phone app call. Sandbox = the simulated payment
// (mock_payment_event), which only works while test payments are on.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
const SECRET = "test-server-secret-0123456789-abcdefghijklmnop";
beforeAll(async () => {
  t = await createTestDatabase();
  await t.admin(`select private.set_payment_server_secret('${SECRET}')`);
});

const order = async (id: string) =>
  (await t.admin<{ status: string; total_minor: string }>(`select status, total_minor from public.orders where id = '${id}'`))[0];
const parts = (id: string) =>
  t.admin<{ store_id: string; status: string; subtotal_minor: string }>(`select store_id, status, subtotal_minor from public.seller_orders where order_id = '${id}' order by subtotal_minor`);

describe("sandbox payments", () => {
  it("a successful sandbox payment marks the order and every seller's part paid", async () => {
    const o = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    expect(await t.pay(U.buyer, o.payment_id)).toBe("paid");
    expect((await order(o.order_id)).status).toBe("paid");
    expect((await parts(o.order_id)).map((p) => p.status)).toEqual(["paid"]);
  });

  it("a failed payment leaves the order unpaid and the buyer can try again", async () => {
    const o = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    expect(await t.pay(U.buyer, o.payment_id, t.newEventId(), "payment.failed")).toBe("failed");
    expect((await order(o.order_id)).status).toBe("pending_payment");
    const [retry] = await t.as<{ id: string }>(U.buyer, `select public.retry_payment('${o.order_id}') as id`);
    expect(await t.pay(U.buyer, retry.id)).toBe("paid");
    expect((await order(o.order_id)).status).toBe("paid");
  });

  it("a cancelled payment cancels the order and puts the stock back", async () => {
    const before = await t.stock(LISTING.tea);
    const o = await t.placeOrder(U.buyer, [[LISTING.tea, 2]]);
    await t.as(U.buyer, `select public.cancel_unpaid_order('${o.order_id}')`);
    expect((await order(o.order_id)).status).toBe("cancelled");
    expect(await t.stock(LISTING.tea)).toBe(before);
    // A late "paid" event for the cancelled order changes nothing
    expect(await t.pay(U.buyer, o.payment_id)).not.toBe("paid");
    expect((await order(o.order_id)).status).toBe("cancelled");
  });

  it("a duplicate callback (same event twice) is applied once", async () => {
    const o = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    const ev = t.newEventId();
    expect(await t.pay(U.buyer, o.payment_id, ev)).toBe("paid");
    expect(await t.pay(U.buyer, o.payment_id, ev)).not.toBe("paid");
    const [n] = await t.admin<{ n: number }>(`select count(*)::int n from public.payment_events where payment_id = '${o.payment_id}'`);
    expect(n.n).toBe(1);
  });

  it("with test payments off (the live site), the sandbox can't mark anything paid", async () => {
    const o = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    await t.admin(`update public.platform_settings set test_payments_enabled = false where id`);
    try {
      await expect(t.pay(U.buyer, o.payment_id)).rejects.toThrow();
      expect((await order(o.order_id)).status).toBe("pending_payment");
    } finally {
      await t.admin(`update public.platform_settings set test_payments_enabled = true, payment_mode = 'platform' where id`);
      await t.as(U.buyer, `select public.cancel_unpaid_order('${o.order_id}')`);
    }
  });
});

describe("gateway callbacks", () => {
  it("only the server, with its secret and the exact amount, settles; a second callback changes nothing", async () => {
    await t.as(U.admin, `select public.admin_update_gateway('chapa', true, 'test', null, 'Chapa test mode for mobile tests')`);
    const o = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    const [c] = await t.as<{ checkout_id: string }>(U.buyer, `select * from public.start_gateway_checkout('order', '${o.order_id}', 'chapa')`);
    const settle = (secret: string, amount: number) =>
      t.as<{ r: string }>(null, `select public.settle_gateway_checkout('${secret}', '${c.checkout_id}', 'chapa', 'ref1', ${amount}, 'ETB') as r`);
    await expect(settle("wrong-secret", 50000)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(settle(SECRET, 1)).rejects.toThrow(/AMOUNT_MISMATCH/);
    expect((await settle(SECRET, 50000))[0].r).toBe("paid");
    expect((await settle(SECRET, 50000))[0].r).toBe("paid");
    const [n] = await t.admin<{ n: number }>(`select count(*)::int n from public.payments where order_id = '${o.order_id}' and status = 'succeeded'`);
    expect(n.n).toBe(1);
    expect((await order(o.order_id)).status).toBe("paid");
  });
});

describe("many sellers in one cart", () => {
  let orderId = "";
  beforeAll(async () => {
    const o = await t.paidOrder(U.buyer, [[LISTING.phone, 1], [LISTING.tea, 2]]);
    orderId = o.order_id;
  });

  it("one order, one part per seller, totals from the database", async () => {
    const p = await parts(orderId);
    expect(p.map((x) => [x.store_id, Number(x.subtotal_minor)])).toEqual([
      [STORE.phones, 100000],
      [STORE.tea, 100000],
    ]);
    expect(Number((await order(orderId)).total_minor)).toBe(200000);
  });

  it("each seller sees only their own part and its items", async () => {
    const mine = await t.as<{ store_id: string }>(U.seller, `select store_id from public.seller_orders where order_id = '${orderId}'`);
    expect(mine.map((r) => r.store_id)).toEqual([STORE.phones]);
    const items = await t.as<{ title: string }>(U.seller, `select title from public.order_items where order_id = '${orderId}'`);
    expect(items.map((i) => i.title)).toEqual(["Phone X 128 GB"]);
    const theirs = await t.as<{ store_id: string }>(U.other, `select store_id from public.seller_orders where order_id = '${orderId}'`);
    expect(theirs.map((r) => r.store_id)).toEqual([STORE.tea]);
  });

  it("a seller can only move their own part forward", async () => {
    const [teaPart] = await t.admin<{ id: string }>(`select id from public.seller_orders where order_id = '${orderId}' and store_id = '${STORE.tea}'`);
    await expect(t.as(U.seller, `select public.seller_update_order_status('${teaPart.id}', 'processing', null)`)).rejects.toThrow();
    await t.as(U.other, `select public.seller_update_order_status('${teaPart.id}', 'processing', null)`);
    const p = await t.admin<{ store_id: string; status: string }>(`select store_id, status from public.seller_orders where order_id = '${orderId}' order by store_id`);
    expect(p.find((x) => x.store_id === STORE.tea)?.status).toBe("processing");
    expect(p.find((x) => x.store_id === STORE.phones)?.status).toBe("paid");
  });
});

describe("unauthorized order access", () => {
  it("another user can't read, pay, cancel or retry someone else's order", async () => {
    const o = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    expect(await t.as(U.other, `select id from public.orders where id = '${o.order_id}'`)).toHaveLength(0);
    expect(await t.as(U.other, `select id from public.payments where order_id = '${o.order_id}'`)).toHaveLength(0);
    await expect(t.pay(U.other, o.payment_id)).rejects.toThrow();
    await expect(t.as(U.other, `select public.cancel_unpaid_order('${o.order_id}')`)).rejects.toThrow();
    await expect(t.as(U.other, `select public.retry_payment('${o.order_id}')`)).rejects.toThrow();
    await expect(t.as(U.other, `select * from public.start_gateway_checkout('order', '${o.order_id}', 'chapa')`)).rejects.toThrow(/ORDER_NOT_PAYABLE/);
    expect((await order(o.order_id)).status).toBe("pending_payment");
    expect(await t.as(null, `select id from public.orders`).catch(() => [])).toHaveLength(0);
  });

  it("someone else's direct-payment accounts and disputes are out of reach", async () => {
    const o = await t.paidOrder(U.buyer, [[LISTING.tea, 1]]);
    const part = o.byStore(STORE.tea);
    expect(await t.as(U.seller, `select * from public.order_payment_accounts('${o.order_id}')`)).toHaveLength(0);
    await expect(
      t.as(U.seller, `select public.open_dispute('${part}', 'not_received', 'It never arrived at my door', 100)`),
    ).rejects.toThrow(/ORDER_NOT_FOUND/);
  });
});
