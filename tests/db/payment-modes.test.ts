// PAYMENT MODES — the admin switch between "pay through Marzeneb" (with
// commission and service fee) and "pay each other" (buyer pays the seller's
// telebirr / bank account directly, seller confirms).
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

const setMode = (mode: string, commission = 0, feeBps = 0, feeFixed = 0) =>
  t.as(U.admin, `select public.admin_update_payment_settings('${mode}', ${commission}, ${feeBps}, ${feeFixed}, 'Testing payment modes')`);

const addAccount = (user: string, method: string, number: string, provider = "null") =>
  t.as<{ id: string }>(user, `select public.seller_add_payment_account('${method}', 'Account Holder', '${number}', ${provider}) as id`);

async function sellerOrders(orderId: string) {
  return t.admin<{ id: string; store_id: string; status: string; direct_status: string | null; commission_minor: string }>(
    `select id, store_id, status, direct_status, commission_minor from public.seller_orders where order_id = '${orderId}' order by store_id`,
  );
}
const orderRow = async (orderId: string) =>
  (await t.admin<{ status: string; total_minor: string; service_fee_minor: string; payment_mode: string }>(
    `select status, total_minor, service_fee_minor, payment_mode from public.orders where id = '${orderId}'`,
  ))[0];

describe("the setting", () => {
  it("starts as 'pay through Marzeneb' with no fees, and anyone can read it", async () => {
    const [s] = await t.as<{ payment_mode: string; commission_bps: number }>(null, `select * from public.payment_settings()`);
    expect(s.payment_mode).toBe("platform");
    expect(s.commission_bps).toBe(0);
  });

  it("only an admin can change it, with a reason, and it is written to the audit log", async () => {
    await expect(t.as(U.seller, `select public.admin_update_payment_settings('direct', 0, 0, 0, 'I want it free')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.moderator, `select public.admin_update_payment_settings('direct', 0, 0, 0, 'I want it free')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.admin, `select public.admin_update_payment_settings('direct', 0, 0, 0, '')`)).rejects.toThrow(/REASON_REQUIRED/);
    await expect(t.as(U.admin, `select public.admin_update_payment_settings('direct', 5000, 0, 0, 'Too high commission')`)).rejects.toThrow(/INVALID_SETTING/);
    await expect(t.as(U.admin, `select public.admin_update_payment_settings('free', 0, 0, 0, 'Unknown mode test')`)).rejects.toThrow(/INVALID_SETTING/);
    await setMode("platform", 500, 200, 1000);
    const log = await t.admin<{ action: string; target_type: string }>(`select action, target_type from public.admin_audit_log where action = 'payment_settings_changed'`);
    expect(log.length).toBe(1);
    expect(log[0].target_type).toBe("settings");
  });

  it("nobody can change the settings table directly", async () => {
    await expect(t.as(U.admin, `update public.platform_settings set payment_mode = 'direct'`)).rejects.toThrow();
    await expect(t.as(U.buyer, `select * from public.platform_settings`)).rejects.toThrow();
  });
});

describe("pay through Marzeneb: commission and service fee", () => {
  it("adds the service fee for the buyer and records the commission for the seller", async () => {
    await setMode("platform", 500, 200, 1000); // 5% commission, 2% + 10 birr service fee
    const order = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]); // 500 birr
    const o = await orderRow(order.order_id);
    expect(Number(o.service_fee_minor)).toBe(1000 + 1000); // 2% of 500 = 10 birr, + 10 birr
    expect(Number(o.total_minor)).toBe(50000 + 2000);
    const [so] = await sellerOrders(order.order_id);
    expect(Number(so.commission_minor)).toBe(2500); // 5% of 500 birr
    const [p] = await t.admin<{ amount_minor: string }>(`select amount_minor from public.payments where id = '${order.payment_id}'`);
    expect(Number(p.amount_minor)).toBe(52000);
    await t.pay(U.buyer, order.payment_id);
    expect((await orderRow(order.order_id)).status).toBe("paid");
  });

  it("changing the setting later never changes existing orders", async () => {
    const order = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    await setMode("platform", 0, 0, 0);
    const o = await orderRow(order.order_id);
    expect(Number(o.total_minor)).toBe(52000);
    const [so] = await sellerOrders(order.order_id);
    expect(Number(so.commission_minor)).toBe(2500);
    await t.as(U.buyer, `select public.cancel_unpaid_order('${order.order_id}')`);
  });
});

describe("sellers' payment accounts", () => {
  it("are checked and limited", async () => {
    await expect(addAccount(U.seller, "telebirr", "abc")).rejects.toThrow(/INVALID_ACCOUNT/);
    await expect(addAccount(U.seller, "other", "1000123456")).rejects.toThrow(/INVALID_ACCOUNT/); // no bank name
    await expect(addAccount(U.seller, "paypal", "1000123456")).rejects.toThrow(/INVALID_ACCOUNT/);
    await expect(addAccount(U.buyer, "telebirr", "0911223344")).rejects.toThrow(/NO_STORE/);
    await addAccount(U.seller, "telebirr", "0911 223 344");
    await expect(addAccount(U.seller, "telebirr", "0911 223 344")).rejects.toThrow(/ACCOUNT_EXISTS/);
    await addAccount(U.seller, "other", "5000123456", "'Zemen Bank'");
  });

  it("are private: other people can't read, add or delete them", async () => {
    expect(await t.as(U.buyer, `select * from public.seller_payment_accounts`)).toEqual([]);
    expect((await t.as(U.seller, `select * from public.seller_payment_accounts`)).length).toBe(2);
    await expect(t.as(U.buyer, `insert into public.seller_payment_accounts (store_id, method, account_name, account_number) values ('${STORE.phones}', 'telebirr', 'Thief', '0911000000')`)).rejects.toThrow();
    const [acc] = await t.admin<{ id: string }>(`select id from public.seller_payment_accounts where method = 'other'`);
    await expect(t.as(U.other, `select public.seller_remove_payment_account('${acc.id}')`)).rejects.toThrow(/NOT_FOUND/);
    await t.as(U.seller, `select public.seller_remove_payment_account('${acc.id}')`);
  });
});

describe("pay each other (direct)", () => {
  it("checkout needs every seller to have a payment account", async () => {
    await setMode("direct", 500, 200, 1000); // fees are ignored in direct mode
    await expect(t.placeOrder(U.buyer, [[LISTING.tea, 1]])).rejects.toThrow(/SELLER_NO_PAYMENT_ACCOUNT:Tea Shop/);
    await addAccount(U.other, "cbe", "1000987654321");
  });

  it("Marzeneb rewards can't be used (the buyer pays the seller, not Marzeneb)", async () => {
    await expect(
      t.placeOrder(U.buyer, [[LISTING.tea, 1]], `, null, null, '00000000-0000-0000-0000-000000000000'`),
    ).rejects.toThrow(/VOUCHER_NOT_IN_DIRECT_MODE/);
  });

  it("an order has no Marzeneb payment, no fees, and shows the sellers' accounts only to its buyer", async () => {
    const order = await t.placeOrder(U.buyer, [[LISTING.phone, 1], [LISTING.tea, 2]]);
    expect(order.payment_id).toBeNull();
    const o = await orderRow(order.order_id);
    expect(o.payment_mode).toBe("direct");
    expect(Number(o.service_fee_minor)).toBe(0);
    expect(Number(o.total_minor)).toBe(100000 + 2 * 50000);
    const parts = await sellerOrders(order.order_id);
    expect(parts.every((p) => p.direct_status === "awaiting" && Number(p.commission_minor) === 0)).toBe(true);

    const accounts = await t.as<{ method: string; account_number: string }>(U.buyer, `select * from public.order_payment_accounts('${order.order_id}')`);
    expect(accounts.map((a) => a.method).sort()).toEqual(["cbe", "telebirr"]);
    expect(await t.as(U.seller, `select * from public.order_payment_accounts('${order.order_id}')`)).toEqual([]);
    await expect(t.as(U.buyer, `select public.retry_payment('${order.order_id}')`)).rejects.toThrow(/ORDER_NOT_PAYABLE/);
    await t.as(U.buyer, `select public.cancel_unpaid_order('${order.order_id}')`);
  });

  it("buyer reports, seller rejects or confirms; the order is paid when every seller confirmed", async () => {
    const order = await t.placeOrder(U.buyer, [[LISTING.phone, 1], [LISTING.tea, 1]]);
    const parts = await sellerOrders(order.order_id);
    const phonePart = parts.find((p) => p.store_id === STORE.phones)!.id;
    const teaPart = parts.find((p) => p.store_id === STORE.tea)!.id;
    const report = (user: string, part: string, method: string, ref: string) =>
      t.as(user, `select public.buyer_report_direct_payment('${part}', '${method}', '${ref}')`);

    await expect(report(U.buyer, phonePart, "cbe", "FT2612ABC")).rejects.toThrow(/INVALID_METHOD/); // the phone store has no CBE account
    await expect(report(U.buyer, phonePart, "telebirr", "<x>")).rejects.toThrow(/INVALID_REFERENCE/);
    await expect(report(U.other, phonePart, "telebirr", "CLK8H2XYZ9")).rejects.toThrow(/ORDER_NOT_FOUND/);
    await report(U.buyer, phonePart, "telebirr", "CLK8H2XYZ9");
    const notes = await t.admin<{ kind: string }>(`select kind from public.notifications where user_id = '${U.seller}' and kind = 'payment_reported'`);
    expect(notes.length).toBe(1);

    // Only the right seller can answer
    await expect(t.as(U.other, `select public.seller_confirm_direct_payment('${phonePart}')`)).rejects.toThrow(/ORDER_NOT_FOUND/);
    await expect(t.as(U.buyer, `select public.seller_confirm_direct_payment('${phonePart}')`)).rejects.toThrow(/ORDER_NOT_FOUND/);
    await expect(t.as(U.seller, `select public.seller_reject_direct_payment('${phonePart}', 'no')`)).rejects.toThrow(/NOTE_REQUIRED/);
    await t.as(U.seller, `select public.seller_reject_direct_payment('${phonePart}', 'No money arrived with that number')`);
    expect((await sellerOrders(order.order_id)).find((p) => p.id === phonePart)!.direct_status).toBe("rejected");

    await report(U.buyer, phonePart, "telebirr", "CLK8H2XYZ0");
    await t.as(U.seller, `select public.seller_confirm_direct_payment('${phonePart}')`);
    let now = await sellerOrders(order.order_id);
    expect(now.find((p) => p.id === phonePart)!.status).toBe("paid");
    expect((await orderRow(order.order_id)).status).toBe("pending_payment"); // tea shop not paid yet
    await expect(t.as(U.seller, `select public.seller_confirm_direct_payment('${phonePart}')`)).rejects.toThrow(/PAYMENT_ALREADY_HANDLED/);
    await expect(report(U.buyer, phonePart, "telebirr", "CLK8H2XYZ1")).rejects.toThrow(/PAYMENT_ALREADY_HANDLED/);

    // A seller may also confirm money that arrived without a reported reference
    await t.as(U.other, `select public.seller_confirm_direct_payment('${teaPart}')`);
    now = await sellerOrders(order.order_id);
    expect(now.every((p) => p.status === "paid" && p.direct_status === "confirmed")).toBe(true);
    expect((await orderRow(order.order_id)).status).toBe("paid");
    const buyerNotes = await t.admin<{ kind: string }>(`select kind from public.notifications where user_id = '${U.buyer}' and kind in ('payment_confirmed', 'payment_rejected')`);
    expect(buyerNotes.map((n) => n.kind).sort()).toEqual(["payment_confirmed", "payment_confirmed", "payment_rejected"]);
  });

  it("cancelling keeps the parts the buyer already reported paying; the rest goes back to stock", async () => {
    const phoneBefore = await t.stock(LISTING.phone);
    const teaBefore = await t.stock(LISTING.tea);
    const order = await t.placeOrder(U.buyer, [[LISTING.phone, 1], [LISTING.tea, 3]]);
    const parts = await sellerOrders(order.order_id);
    const phonePart = parts.find((p) => p.store_id === STORE.phones)!.id;
    await t.as(U.buyer, `select public.buyer_report_direct_payment('${phonePart}', 'telebirr', 'REF123456')`);
    await t.as(U.buyer, `select public.cancel_unpaid_order('${order.order_id}')`);

    const after = await sellerOrders(order.order_id);
    expect(after.find((p) => p.store_id === STORE.tea)!.status).toBe("cancelled");
    expect(after.find((p) => p.id === phonePart)!.status).toBe("awaiting_payment");
    expect(await t.stock(LISTING.tea)).toBe(teaBefore);
    expect(await t.stock(LISTING.phone)).toBe(phoneBefore - 1);
    expect((await orderRow(order.order_id)).status).toBe("pending_payment");
    // nothing left that the buyer can cancel
    await expect(t.as(U.buyer, `select public.cancel_unpaid_order('${order.order_id}')`)).rejects.toThrow(/ORDER_NOT_CANCELLABLE/);

    // The seller can't find the money → rejects → after the time runs out it is released
    await t.as(U.seller, `select public.seller_reject_direct_payment('${phonePart}', 'Nothing arrived in my telebirr')`);
    await t.admin(`update public.orders set expires_at = now() - interval '1 minute' where id = '${order.order_id}'`);
    await t.admin(`select private.expire_stale_orders()`);
    expect((await orderRow(order.order_id)).status).toBe("cancelled");
    expect(await t.stock(LISTING.phone)).toBe(phoneBefore);
  });

  it("after 24 hours unreported parts are released, reported ones wait for the seller", async () => {
    const order = await t.placeOrder(U.buyer, [[LISTING.phone, 1], [LISTING.tea, 1]]);
    const parts = await sellerOrders(order.order_id);
    const phonePart = parts.find((p) => p.store_id === STORE.phones)!.id;
    await t.as(U.buyer, `select public.buyer_report_direct_payment('${phonePart}', 'telebirr', 'REF999999')`);
    await t.admin(`update public.orders set expires_at = now() - interval '1 minute' where id = '${order.order_id}'`);
    await t.admin(`select private.expire_stale_orders()`);
    const after = await sellerOrders(order.order_id);
    expect(after.find((p) => p.store_id === STORE.tea)!.status).toBe("cancelled");
    expect(after.find((p) => p.id === phonePart)!.status).toBe("awaiting_payment");
    await t.as(U.seller, `select public.seller_confirm_direct_payment('${phonePart}')`);
    expect((await orderRow(order.order_id)).status).toBe("paid");
  });

  it("switching back to 'pay through Marzeneb' works for new orders", async () => {
    await setMode("platform", 0, 0, 0);
    const order = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    expect(order.payment_id).toBeTruthy();
    expect(await t.pay(U.buyer, order.payment_id)).toBe("paid");
  });
});
