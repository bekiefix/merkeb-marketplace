// SHOPPING RULES — prices, stock, privacy of orders, payments counted once.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

describe("prices and stock come from the database", () => {
  it("the order total is calculated from the listing price, not from the visitor", async () => {
    const order = await t.placeOrder(U.buyer, [[LISTING.phone, 2]]);
    const [o] = await t.admin<{ total_minor: number }>(`select total_minor from public.orders where id = '${order.order_id}'`);
    expect(Number(o.total_minor)).toBe(2 * 100000);
    await t.as(U.buyer, `select public.cancel_unpaid_order('${order.order_id}')`);
  });

  it("buyers can't change prices, orders or payments directly", async () => {
    await t.as(U.buyer, `update public.listings set price_minor = 1 where id = '${LISTING.phone}'`).catch(() => []);
    const [l] = await t.admin<{ p: number }>(`select price_minor p from public.listings where id = '${LISTING.phone}'`);
    expect(Number(l.p)).toBe(100000);

    await expect(t.as(U.buyer, `insert into public.orders (buyer_id, total_minor) values ('${U.buyer}', 1)`)).rejects.toThrow();
    await expect(t.as(U.buyer, `update public.orders set total_minor = 1`)).rejects.toThrow();
    await expect(t.as(U.buyer, `update public.payments set status = 'succeeded'`)).rejects.toThrow();
  });

  it("you can't buy more than is in stock", async () => {
    await expect(t.placeOrder(U.buyer, [[LISTING.phone, 6]])).rejects.toThrow(/OUT_OF_STOCK/);
  });

  it("stock goes down when ordering and comes back when the order is cancelled", async () => {
    const before = await t.stock(LISTING.phone);
    const order = await t.placeOrder(U.buyer, [[LISTING.phone, 2]]);
    expect(await t.stock(LISTING.phone)).toBe(before - 2);
    await t.as(U.buyer, `select public.cancel_unpaid_order('${order.order_id}')`);
    expect(await t.stock(LISTING.phone)).toBe(before);
  });

  it("sellers can't buy their own listings", async () => {
    // blocked already when adding it to the cart
    await expect(t.placeOrder(U.seller, [[LISTING.phone, 1]])).rejects.toThrow(/own listing/i);
  });

  it("an empty cart can't be checked out", async () => {
    await t.setCart(U.buyer, []);
    await expect(t.as(U.buyer, `select * from public.place_order('Test Buyer', '+251911234567', 'Addis', 'Bole')`)).rejects.toThrow(/CART_EMPTY/);
  });

  it("anonymous visitors can't check out", async () => {
    await expect(t.as(null, `select * from public.place_order('X', '+251911234567', 'Addis', 'Bole')`)).rejects.toThrow();
  });
});

describe("payments (mock)", () => {
  it("the same payment event counted twice is only applied once", async () => {
    const order = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    const event = t.newEventId();
    expect(await t.pay(U.buyer, order.payment_id, event)).toBe("paid");
    expect(await t.pay(U.buyer, order.payment_id, event)).not.toBe("paid");
    const [n] = await t.admin<{ n: number }>(`select count(*)::int n from public.payment_events where payment_id = '${order.payment_id}'`);
    expect(n.n).toBe(1);
  });

  it("a failed payment can't be turned into a paid one later by the same event", async () => {
    const order = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    const event = t.newEventId();
    expect(await t.pay(U.buyer, order.payment_id, event, "payment.failed")).toBe("failed");
    expect(await t.pay(U.buyer, order.payment_id, event, "payment.succeeded")).not.toBe("paid");
    const [o] = await t.admin<{ status: string }>(`select status from public.orders where id = '${order.order_id}'`);
    expect(o.status).toBe("pending_payment");
  });

  it("nobody can pay someone else's order", async () => {
    const order = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    await expect(t.pay(U.other, order.payment_id)).rejects.toThrow();
  });
});

describe("who can see an order", () => {
  let orderId = "";
  let sellerOrderId = "";
  beforeAll(async () => {
    const o = await t.paidOrder(U.buyer, [[LISTING.phone, 1]]);
    orderId = o.order_id;
    sellerOrderId = o.byStore(STORE.phones);
  });

  it("the buyer sees their order", async () => {
    expect(await t.as(U.buyer, `select id from public.orders where id = '${orderId}'`)).toHaveLength(1);
  });

  it("the seller sees their part, with the delivery address", async () => {
    expect(await t.as(U.seller, `select id from public.seller_orders where id = '${sellerOrderId}'`)).toHaveLength(1);
  });

  it("other people and anonymous visitors see nothing", async () => {
    expect(await t.as(U.other, `select id from public.orders where id = '${orderId}'`)).toHaveLength(0);
    expect(await t.as(U.other, `select id from public.seller_orders where id = '${sellerOrderId}'`)).toHaveLength(0);
    expect(await t.as(U.other, `select id from public.order_items where seller_order_id = '${sellerOrderId}'`)).toHaveLength(0);
    const anon = await t.as(null, `select id from public.orders`).catch(() => []); // refused or empty
    expect(anon).toHaveLength(0);
  });

  it("people can't read each other's private profile details or carts", async () => {
    await t.setCart(U.buyer, [[LISTING.tea, 1]]);
    expect(await t.as(U.other, `select * from public.cart_items where user_id = '${U.buyer}'`)).toHaveLength(0);
    expect(await t.as(U.other, `select phone from public.profiles where id = '${U.buyer}'`).catch(() => [])).toHaveLength(0);
  });
});

describe("delivery and reviews", () => {
  it("only the right seller can move an order forward, and only the buyer can confirm it", async () => {
    const o = await t.paidOrder(U.buyer, [[LISTING.phone, 1]]);
    const so = o.byStore(STORE.phones);
    await expect(t.as(U.other, `select public.seller_update_order_status('${so}', 'shipped', 'fake')`)).rejects.toThrow();
    await expect(t.as(U.buyer, `select public.seller_update_order_status('${so}', 'shipped', 'fake')`)).rejects.toThrow();
    await t.as(U.seller, `select public.seller_update_order_status('${so}', 'shipped', 'Bole Express 4471')`);
    await expect(t.as(U.seller, `select public.buyer_confirm_received('${so}')`)).rejects.toThrow();
    await t.as(U.buyer, `select public.buyer_confirm_received('${so}')`);
    const [s] = await t.admin<{ status: string }>(`select status from public.seller_orders where id = '${so}'`);
    expect(s.status).toBe("completed");
  });

  it("only real buyers review, once per item, after receiving it", async () => {
    const o = await t.paidOrder(U.buyer, [[LISTING.phone, 1]]);
    const so = o.byStore(STORE.phones);
    const [item] = await t.admin<{ id: string }>(`select id from public.order_items where seller_order_id = '${so}'`);
    const review = (who: string) => t.as(who, `select public.submit_review('${item.id}', 5::smallint, 'Great phone')`);

    await expect(review(U.buyer)).rejects.toThrow(/NOT_COMPLETED/);
    await t.as(U.seller, `select public.seller_update_order_status('${so}', 'shipped', 'Bole Express')`);
    await t.as(U.buyer, `select public.buyer_confirm_received('${so}')`);
    await expect(review(U.other)).rejects.toThrow();
    await expect(t.as(U.buyer, `select public.submit_review('${item.id}', 6::smallint, 'x')`)).rejects.toThrow(/INVALID_RATING/);
    await review(U.buyer);
    await review(U.buyer); // a second time updates the same review
    const [n] = await t.admin<{ n: number }>(`select count(*)::int n from public.reviews where order_item_id = '${item.id}'`);
    expect(n.n).toBe(1);
  });
});
