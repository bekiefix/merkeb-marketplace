// MONEY RULES — discount codes, refunds and disputes can never pay out too much.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
  await t.as(U.seller, `insert into public.coupons (store_id, code, kind, percent_off) values ('${STORE.phones}', 'SAVE10', 'percent', 10)`);
  await t.as(U.seller, `insert into public.coupons (store_id, code, kind, amount_off_minor) values ('${STORE.phones}', 'HUGE', 'fixed', 99999900)`);
  await t.as(U.seller, `insert into public.coupons (store_id, code, kind, amount_off_minor, max_uses) values ('${STORE.phones}', 'ONCE', 'fixed', 5000, 1)`);
});

const total = async (orderId: string) =>
  Number((await t.admin<{ v: number }>(`select total_minor v from public.orders where id = '${orderId}'`))[0].v);

describe("discount codes", () => {
  it("only the store owner can create codes for a store", async () => {
    await expect(
      t.as(U.other, `insert into public.coupons (store_id, code, kind, percent_off) values ('${STORE.phones}', 'STEAL90', 'percent', 90)`),
    ).rejects.toThrow();
  });

  it("a 10% code takes exactly 10% off that store's items", async () => {
    const o = await t.placeOrder(U.buyer, [[LISTING.phone, 1]], ", null, 'save10'");
    expect(await total(o.order_id)).toBe(90000);
    await t.as(U.buyer, `select public.cancel_unpaid_order('${o.order_id}')`);
  });

  it("a code bigger than the price still leaves 1 birr to pay (never free or negative)", async () => {
    const o = await t.placeOrder(U.buyer, [[LISTING.phone, 1]], ", null, 'HUGE'");
    expect(await total(o.order_id)).toBe(100);
    await t.as(U.buyer, `select public.cancel_unpaid_order('${o.order_id}')`);
  });

  it("a code only works on its own store's items", async () => {
    await expect(t.placeOrder(U.buyer, [[LISTING.tea, 1]], ", null, 'SAVE10'")).rejects.toThrow(/COUPON/);
  });

  it("a code limited to 1 use can't be used twice", async () => {
    await t.paidOrder(U.buyer, [[LISTING.phone, 1]], ", null, 'ONCE'");
    await expect(t.placeOrder(U.other, [[LISTING.phone, 1]], ", null, 'ONCE'")).rejects.toThrow(/COUPON/);
  });

  it("unknown codes are refused", async () => {
    await expect(t.placeOrder(U.buyer, [[LISTING.phone, 1]], ", null, 'NOPE1'")).rejects.toThrow(/COUPON_NOT_FOUND/);
  });
});

describe("disputes and refunds", () => {
  let disputeId = "";
  let orderId = "";
  let sellerOrderId = "";

  beforeAll(async () => {
    const o = await t.paidOrder(U.buyer, [[LISTING.phone, 1], [LISTING.tea, 2]]); // 1,000 + 1,000 birr
    orderId = o.order_id;
    sellerOrderId = o.byStore(STORE.phones);
  });

  it("only the buyer can open a dispute, and not for more than that store was paid", async () => {
    await expect(t.as(U.other, `select public.open_dispute('${sellerOrderId}', 'not_received', 'It never arrived at all', 1000)`)).rejects.toThrow();
    await expect(
      t.as(U.buyer, `select public.open_dispute('${sellerOrderId}', 'not_received', 'It never arrived at all', 999999999)`),
    ).rejects.toThrow(/INVALID_AMOUNT/);
    const [d] = await t.as<{ id: string }>(U.buyer, `select public.open_dispute('${sellerOrderId}', 'not_received', 'It never arrived at all', 100000) as id`);
    disputeId = d.id;
  });

  it("other sellers can't see or answer it", async () => {
    expect(await t.as(U.other, `select id from public.disputes where id = '${disputeId}'`)).toHaveLength(0);
    await expect(t.as(U.other, `select public.seller_answer_dispute('${disputeId}', 1000, 'Sorry')`)).rejects.toThrow();
  });

  it("nobody can write refunds directly", async () => {
    await expect(
      t.as(U.buyer, `insert into public.refunds (order_id, seller_order_id, amount_minor, provider_reference, issued_by) values ('${orderId}', '${sellerOrderId}', 1, 'x', 'seller')`),
    ).rejects.toThrow();
  });

  it("the seller can't refund more than is left", async () => {
    await expect(t.as(U.seller, `select public.seller_answer_dispute('${disputeId}', 100001, 'Here you go')`)).rejects.toThrow(/REFUND_TOO_LARGE/);
  });

  it("a partial refund, then the total refunded never goes above what was paid", async () => {
    await t.as(U.seller, `select public.seller_answer_dispute('${disputeId}', 40000, 'Half back, sorry for the delay')`);
    const [r] = await t.admin<{ v: number }>(`select coalesce(sum(amount_minor), 0)::int v from public.refunds where seller_order_id = '${sellerOrderId}'`);
    expect(r.v).toBe(40000);
    const [left] = await t.as<{ v: number }>(U.buyer, `select public.dispute_refundable('${sellerOrderId}')::int as v`);
    expect(left.v).toBe(60000);
  });

  it("moderators can't decide money; admins can't refund more than is left", async () => {
    const [d] = await t.as<{ id: string }>(U.buyer, `select public.open_dispute('${sellerOrderId}', 'damaged', 'The box was broken inside', 60000) as id`);
    await t.as(U.seller, `select public.seller_answer_dispute('${d.id}', 0, 'It was fine when shipped')`);
    await t.as(U.buyer, `select public.buyer_escalate_dispute('${d.id}', 'Please look at my photos')`);
    await expect(t.as(U.moderator, `select public.admin_resolve_dispute('${d.id}', 1000, 'Moderator trying to refund')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.admin, `select public.admin_resolve_dispute('${d.id}', 60001, 'Too much refund test')`)).rejects.toThrow(/REFUND_TOO_LARGE/);
    await t.as(U.admin, `select public.admin_resolve_dispute('${d.id}', 60000, 'Photos show damage on arrival')`);
    const [r] = await t.admin<{ v: number }>(`select sum(amount_minor)::int v from public.refunds where seller_order_id = '${sellerOrderId}'`);
    expect(r.v).toBe(100000); // exactly what was paid to that store — not one santim more
    await expect(
      t.as(U.buyer, `select public.open_dispute('${sellerOrderId}', 'other', 'Trying to get even more money', 100)`),
    ).rejects.toThrow(/NOT_DISPUTABLE|NOTHING_TO_REFUND/);
  });

  it("every admin decision is written to the audit log, which nobody can change", async () => {
    const [n] = await t.admin<{ n: number }>(`select count(*)::int n from public.admin_audit_log where action = 'dispute.resolve'`);
    expect(n.n).toBe(1);
    await expect(t.as(U.admin, `update public.admin_audit_log set reason = 'changed'`)).rejects.toThrow();
    await expect(t.as(U.admin, `delete from public.admin_audit_log`)).rejects.toThrow();
  });
});
