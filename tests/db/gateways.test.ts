// PAYMENT GATEWAYS — the database decides amounts; only the server (with
// its secret) can mark a checkout paid; amounts must match; late payments
// are flagged for refund.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, U, type TestDb } from "./harness";

let t: TestDb;
const SECRET = "test-server-secret-0123456789-abcdefghijklmnop";
beforeAll(async () => {
  t = await createTestDatabase();
  await t.admin(`select private.set_payment_server_secret('${SECRET}')`);
});

type Start = { checkout_id: string; amount_minor: string; currency: string; etb_amount_minor: string };
const start = (user: string, kind: string, target: string, gateway: string) =>
  t.as<Start>(user, `select * from public.start_gateway_checkout('${kind}', '${target}', '${gateway}')`);
const settle = (who: string | null, secret: string, checkout: string, gateway: string, amount: number | string, currency: string) =>
  t.as<{ r: string }>(who, `select public.settle_gateway_checkout('${secret}', '${checkout}', '${gateway}', 'sess_123', ${amount}, '${currency}') as r`);
const orderStatus = async (id: string) => (await t.admin<{ status: string }>(`select status from public.orders where id = '${id}'`))[0].status;

describe("switching gateways on", () => {
  it("only admins; without an enabled gateway (and no test payments) 'pay through Marzeneb' is impossible", async () => {
    await t.admin(`update public.platform_settings set test_payments_enabled = false where id`);
    expect((await t.admin<{ payment_mode: string }>(`select payment_mode from public.platform_settings`))[0].payment_mode).toBe("direct");
    await expect(t.as(U.moderator, `select public.admin_update_gateway('chapa', true, 'test', null, 'Start Chapa')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.admin, `select public.admin_update_gateway('chapa', true, 'test', null, 'Start Chapa test mode')`);
    await t.as(U.admin, `select public.admin_update_payment_settings('platform', 500, 0, 0, 'Use Chapa')`);
    expect((await t.admin<{ payment_mode: string }>(`select payment_mode from public.platform_settings`))[0].payment_mode).toBe("platform");
  });
});

describe("paying an order", () => {
  let orderId = "";
  let checkout = "";

  it("the database sets the amount; only the buyer can start", async () => {
    const order = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]); // 500 birr
    orderId = order.order_id;
    await expect(start(U.other, "order", orderId, "chapa")).rejects.toThrow(/ORDER_NOT_PAYABLE/);
    await expect(start(U.buyer, "order", orderId, "stripe")).rejects.toThrow(/GATEWAY_OFF/);
    const [c] = await start(U.buyer, "order", orderId, "chapa");
    checkout = c.checkout_id;
    expect([Number(c.amount_minor), c.currency]).toEqual([50000, "ETB"]);
  });

  it("nobody can settle without the server secret — not even the buyer", async () => {
    await expect(settle(U.buyer, "guess", checkout, "chapa", 50000, "ETB")).rejects.toThrow(/NOT_ALLOWED/);
    await expect(settle(null, "", checkout, "chapa", 50000, "ETB")).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.buyer, `select * from public.server_get_checkout('nope', '${checkout}')`)).rejects.toThrow(/NOT_ALLOWED/);
    expect(await orderStatus(orderId)).toBe("pending_payment");
  });

  it("the amount and currency must match exactly", async () => {
    await expect(settle(null, SECRET, checkout, "chapa", 100, "ETB")).rejects.toThrow(/AMOUNT_MISMATCH/);
    await expect(settle(null, SECRET, checkout, "chapa", 50000, "USD")).rejects.toThrow(/AMOUNT_MISMATCH/);
    await expect(settle(null, SECRET, checkout, "stripe", 50000, "ETB")).rejects.toThrow(/CHECKOUT_NOT_FOUND/);
  });

  it("the server settles once; the order is paid", async () => {
    expect((await settle(null, SECRET, checkout, "chapa", 50000, "ETB"))[0].r).toBe("paid");
    expect((await settle(null, SECRET, checkout, "chapa", 50000, "ETB"))[0].r).toBe("paid"); // webhook + return: no double effect
    expect(await orderStatus(orderId)).toBe("paid");
    const [p] = await t.admin<{ provider: string; status: string }>(`select provider, status from public.payments where order_id = '${orderId}' and status = 'succeeded'`);
    expect(p.provider).toBe("chapa");
  });

  it("a payment that arrives after the order was cancelled is flagged for refund", async () => {
    const order = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    const [c] = await start(U.buyer, "order", order.order_id, "chapa");
    await t.as(U.buyer, `select public.cancel_unpaid_order('${order.order_id}')`);
    expect((await settle(null, SECRET, c.checkout_id, "chapa", 50000, "ETB"))[0].r).toBe("paid_late");
    expect(await orderStatus(order.order_id)).toBe("cancelled");
    await expect(t.as(U.moderator, `select public.admin_mark_checkout_refunded('${c.checkout_id}', 'Refunded in Chapa')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.admin, `select public.admin_mark_checkout_refunded('${c.checkout_id}', 'Refunded in the Chapa dashboard')`);
  });
});

describe("PayPal charges dollars at the admin's rate", () => {
  it("500 birr at 160 birr per dollar = $3.13", async () => {
    await t.as(U.admin, `select public.admin_update_gateway('paypal', true, 'test', 160, 'Diaspora buyers')`);
    const order = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    const [c] = await start(U.buyer, "order", order.order_id, "paypal");
    expect([Number(c.amount_minor), c.currency]).toEqual([313, "USD"]);
    expect((await settle(null, SECRET, c.checkout_id, "paypal", 313, "USD"))[0].r).toBe("paid");
  });
});

describe("promotions", () => {
  it("are paid online and start immediately", async () => {
    const [{ id }] = await t.as<{ id: string }>(U.seller, `select public.create_promotion('${LISTING.phone}', '7d') as id`);
    await expect(start(U.other, "promotion", id, "chapa")).rejects.toThrow(/PROMOTION_CLOSED/);
    const [c] = await start(U.seller, "promotion", id, "chapa");
    expect((await settle(null, SECRET, c.checkout_id, "chapa", Number(c.amount_minor), "ETB"))[0].r).toBe("paid");
    const [p] = await t.admin<{ status: string; pay_method: string }>(`select status, pay_method from public.promotions where id = '${id}'`);
    expect([p.status, p.pay_method]).toEqual(["active", "chapa"]);
  });
});

describe("switching off", () => {
  it("turning off the last gateway moves the site back to 'pay each other'", async () => {
    await t.as(U.admin, `select public.admin_update_gateway('chapa', false, 'test', null, 'Pause Chapa')`);
    await t.as(U.admin, `select public.admin_update_gateway('paypal', false, 'test', 160, 'Pause PayPal')`);
    expect((await t.admin<{ payment_mode: string }>(`select payment_mode from public.platform_settings`))[0].payment_mode).toBe("direct");
  });
});
