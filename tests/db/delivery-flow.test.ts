// DELIVERY FLOW: job opens on "Start preparing", couriers nearby are told,
// pickup by both sides, buyer confirms and pays fee + tip by cash, transfer
// or online; online money is owed to the courier until an admin pays it out.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, U, type TestDb } from "./harness";

let t: TestDb;
const SECRET = "test-server-secret-0123456789-abcdefghijklmnop";
const COURIER = U.other;
const BOLE = [8.995, 38.786];
const PIASSA = [9.03, 38.752];

const call = (user: string, sql: string) => t.as<{ r: string }>(user, `select ${sql} as r`);
const delivery = async (orderId: string) =>
  (await t.admin<Record<string, unknown>>(`select * from public.deliveries where order_id = '${orderId}'`))[0];

/** Places, pays and (optionally) starts a courier order; returns the delivery. */
async function readyDelivery(start = true) {
  const order = await t.placeOrder(U.buyer, [[LISTING.phone, 1]], `, null, null, null, true, ${PIASSA[0]}, ${PIASSA[1]}`);
  await t.pay(U.buyer, order.payment_id);
  const d = await delivery(order.order_id);
  if (start) await t.as(U.seller, `select public.seller_update_order_status('${d.seller_order_id}', 'processing')`);
  return { orderId: order.order_id, id: d.id as string, sellerOrder: d.seller_order_id as string };
}

async function deliverToBuyer(id: string) {
  await call(COURIER, `public.courier_accept_job('${id}')`);
  await call(COURIER, `public.courier_confirm_pickup('${id}')`);   // courier: "I received the items"
  await call(U.seller, `public.seller_hand_over('${id}')`);         // seller: "Shipped with this courier"
  await call(COURIER, `public.courier_mark_arrived('${id}')`);
}

beforeAll(async () => {
  t = await createTestDatabase();
  await t.admin(`select private.set_payment_server_secret('${SECRET}')`);
  await t.as(U.admin, `select public.admin_update_delivery_settings(true, 5000, 1500, 30, 'Start couriers in Addis')`);
  await t.as(U.seller, `select public.seller_set_pickup_location(${BOLE[0]}, ${BOLE[1]}, 'Shop 12')`);
  await t.admin(`update public.stores set city = 'Addis Ababa' where owner_id = '${U.seller}'`);
  await t.as(COURIER, `select public.courier_apply('Kebede Courier', '+251911000111', 'addis ababa', 'motorbike', 'AB123456789',
    '${COURIER}/id.jpg', '${COURIER}/face.jpg', 'telebirr', 'Kebede Alemu', '0911 000 111')`);
  await t.as(U.moderator, `select public.staff_review_courier('${COURIER}', 'approve', 'ID and photo checked')`);
});

describe("job opens when the seller starts preparing", () => {
  it("paid is not enough; Start preparing opens it and tells couriers in the same city", async () => {
    const { id, sellerOrder } = await readyDelivery(false);
    expect(await t.as(COURIER, `select * from public.courier_open_jobs()`)).toEqual([]);
    await t.as(U.seller, `select public.seller_update_order_status('${sellerOrder}', 'processing')`);
    const jobs = await t.as<{ delivery_id: string }>(COURIER, `select * from public.courier_open_jobs(${BOLE[0]}, ${BOLE[1]})`);
    expect(jobs.map((j) => j.delivery_id)).toEqual([id]);
    const notes = await t.admin(`select 1 from public.notifications where user_id = '${COURIER}' and kind = 'delivery_new_job'`);
    expect(notes.length).toBe(1);
  });
});

describe("buyer pays the fee", () => {
  it("cash with a tip: courier is told the total and confirms", async () => {
    const { orderId, id } = await readyDelivery();
    await deliverToBuyer(id);
    await expect(call(U.buyer, `public.buyer_confirm_delivery('${id}', 'card', 0)`)).rejects.toThrow(/INVALID_METHOD/);
    await expect(call(U.buyer, `public.buyer_confirm_delivery('${id}', 'online', 0)`)).rejects.toThrow(/ONLINE_OFF/); // no gateway yet
    await call(U.buyer, `public.buyer_confirm_delivery('${id}', 'cash', 2000)`);
    const d = await delivery(orderId);
    expect([d.status, d.fee_method, Number(d.tip_minor)]).toEqual(["delivered", "cash", 2000]);
    const [n] = await t.admin<{ body: string }>(`select body from public.notifications where user_id = '${COURIER}' and kind = 'delivery_confirmed' order by created_at desc limit 1`);
    expect(n.body).toContain("cash");
    await call(COURIER, `public.courier_confirm_fee('${id}')`);
    expect((await delivery(orderId)).status).toBe("completed");
  });

  it("online through a gateway: paid by the server, then owed to the courier until an admin pays out", async () => {
    await t.as(U.admin, `select public.admin_update_gateway('chapa', true, 'test', null, 'Start Chapa test mode')`);
    const { orderId, id } = await readyDelivery();
    await deliverToBuyer(id);
    await expect(t.as(U.buyer, `select * from public.start_gateway_checkout('delivery', '${id}', 'chapa')`)).rejects.toThrow(/FEE_NOT_PAYABLE/); // not confirmed yet
    await call(U.buyer, `public.buyer_confirm_delivery('${id}', 'online', 5000)`);
    await expect(t.as(U.other, `select * from public.start_gateway_checkout('delivery', '${id}', 'chapa')`)).rejects.toThrow(/FEE_NOT_PAYABLE/);
    const [c] = await t.as<{ checkout_id: string; amount_minor: string }>(U.buyer, `select * from public.start_gateway_checkout('delivery', '${id}', 'chapa')`);
    const fee = Number((await delivery(orderId)).fee_minor);
    expect(Number(c.amount_minor)).toBe(fee + 5000);
    expect((await call(null as unknown as string, `public.settle_gateway_checkout('${SECRET}', '${c.checkout_id}', 'chapa', 'ref1', ${fee + 5000}, 'ETB')`))[0].r).toBe("paid");
    const d = await delivery(orderId);
    expect([d.status, d.payout_status, d.fee_method]).toEqual(["completed", "owed", "online"]);

    const owed = await t.as<{ courier_id: string; fees_minor: string; tips_minor: string }>(U.admin, `select * from public.admin_courier_payouts()`);
    expect(owed).toHaveLength(1);
    expect([Number(owed[0].fees_minor), Number(owed[0].tips_minor)]).toEqual([fee, 5000]);
    await expect(t.as(U.moderator, `select * from public.admin_courier_payouts()`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(call(U.admin, `public.admin_mark_courier_paid('${COURIER}', '', 'Paid by telebirr')`)).rejects.toThrow(/REFERENCE_REQUIRED/);
    expect(Number((await call(U.admin, `public.admin_mark_courier_paid('${COURIER}', 'TB123', 'Paid by telebirr')`))[0].r)).toBe(fee + 5000);
    expect((await delivery(orderId)).payout_status).toBe("paid");
    await expect(call(U.admin, `public.admin_mark_courier_paid('${COURIER}', 'TB124', 'Again')`)).rejects.toThrow(/NOTHING_OWED/);
  });

  it("online that never arrives: buyer switches to transfer, courier confirms; a late online payment is flagged", async () => {
    const { orderId, id } = await readyDelivery();
    await deliverToBuyer(id);
    await call(U.buyer, `public.buyer_confirm_delivery('${id}', 'online', 0)`);
    const [c] = await t.as<{ checkout_id: string; amount_minor: string }>(U.buyer, `select * from public.start_gateway_checkout('delivery', '${id}', 'chapa')`);
    await call(U.buyer, `public.buyer_change_fee_method('${id}', 'transfer')`);
    await call(COURIER, `public.courier_confirm_fee('${id}')`);
    expect((await delivery(orderId)).status).toBe("completed");
    expect((await call(null as unknown as string, `public.settle_gateway_checkout('${SECRET}', '${c.checkout_id}', 'chapa', 'ref2', ${c.amount_minor}, 'ETB')`))[0].r).toBe("paid_late");
    expect((await delivery(orderId)).payout_status).toBe("none");
  });
});
