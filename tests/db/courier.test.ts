// COURIER DELIVERY — applying, approval, jobs, pickup by both sides, live
// location, buyer confirmation, fee, ratings and privacy.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

const COURIER = U.other; // owns the Tea Shop, but is not part of the phone orders below
const COURIER2 = U.support;
const BOLE = [8.995, 38.786]; // seller's pickup point
const PIASSA = [9.03, 38.752]; // buyer's delivery point (about 5 km away)

const courierOrder = (items: [string, number][], lat = PIASSA[0], lng = PIASSA[1]) =>
  t.placeOrder(U.buyer, items, `, null, null, null, true, ${lat}, ${lng}`);
const delivery = async (orderId: string) =>
  (await t.admin<Record<string, string | number | null>>(`select * from public.deliveries where order_id = '${orderId}'`))[0];
const apply = (user: string, folder = user) =>
  t.as(user, `select public.courier_apply('Kebede Courier', '+251911000111', 'Addis Ababa', 'motorbike', 'AB123456789',
    '${folder}/id.jpg', '${folder}/face.jpg', 'telebirr', 'Kebede Alemu', '0911 000 111')`);
const call = (user: string, fn: string, id: string) => t.as(user, `select public.${fn}('${id}') as r`);

describe("setting up", () => {
  it("courier delivery is off until the admin turns it on", async () => {
    await expect(courierOrder([[LISTING.phone, 1]])).rejects.toThrow(/DELIVERY_NOT_AVAILABLE/);
    await expect(t.as(U.moderator, `select public.admin_update_delivery_settings(true, 5000, 1500, 30, 'Start couriers')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.admin, `select public.admin_update_delivery_settings(true, 5000, 1500, 30, 'Start couriers in Addis')`);
    const [s] = await t.as<{ delivery_enabled: boolean }>(null, `select * from public.delivery_settings()`);
    expect(s.delivery_enabled).toBe(true);
  });

  it("sellers set a private pickup point inside Ethiopia", async () => {
    await expect(t.as(U.seller, `select public.seller_set_pickup_location(0, 0)`)).rejects.toThrow(/INVALID_LOCATION/);
    await t.as(U.seller, `select public.seller_set_pickup_location(${BOLE[0]}, ${BOLE[1]}, 'Shop 12, ground floor')`);
    expect(await t.as(U.buyer, `select * from public.store_pickup_locations`)).toEqual([]);
    expect(await t.as(null, `select * from public.store_pickup_locations`).catch(() => [])).toEqual([]);
  });

  it("checkout estimates the fee per store from the pins", async () => {
    await t.setCart(U.buyer, [[LISTING.phone, 1], [LISTING.tea, 1]]);
    const rows = await t.as<{ store_name: string; has_pickup: boolean; fee_minor: string | null; distance_km: string | null }>(
      U.buyer, `select * from public.estimate_courier_fees(${PIASSA[0]}, ${PIASSA[1]}) order by store_name`);
    expect(rows.map((r) => [r.store_name, r.has_pickup])).toEqual([["Phone Store", true], ["Tea Shop", false]]);
    const km = Number(rows[0].distance_km);
    expect(km).toBeGreaterThan(3);
    expect(km).toBeLessThan(7);
    expect(Number(rows[0].fee_minor)).toBe(5000 + 1500 * Math.ceil(km));
  });

  it("checkout refuses stores without a pickup point, places too far, and pins outside Ethiopia", async () => {
    await expect(courierOrder([[LISTING.phone, 1], [LISTING.tea, 1]])).rejects.toThrow(/STORE_NO_PICKUP:Tea Shop/);
    await expect(courierOrder([[LISTING.phone, 1]], 7.06, 38.47)).rejects.toThrow(/TOO_FAR:Phone Store/); // Hawassa
    await expect(courierOrder([[LISTING.phone, 1]], 51.5, -0.12)).rejects.toThrow(/INVALID_DROP_LOCATION/);
  });
});

describe("becoming a courier", () => {
  it("anyone signed in can apply; files must be in their own folder", async () => {
    await expect(apply(COURIER, U.buyer)).rejects.toThrow(/INVALID_FILES/);
    await apply(COURIER);
    await apply(COURIER2);
    const [c] = await t.admin<{ status: string }>(`select status from public.couriers where user_id = '${COURIER}'`);
    expect(c.status).toBe("pending");
    await expect(t.as(COURIER, `select * from public.courier_open_jobs()`)).rejects.toThrow(/NOT_A_COURIER/);
  });

  it("only admin or moderator approve, with a reason", async () => {
    await expect(t.as(U.seller, `select public.staff_review_courier('${COURIER}', 'approve', 'Looks good to me')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.moderator, `select public.staff_review_courier('${COURIER}', 'approve', '')`)).rejects.toThrow(/REASON_REQUIRED/);
    await t.as(U.moderator, `select public.staff_review_courier('${COURIER}', 'approve', 'Sample ID and photo checked')`);
    await t.as(U.admin, `select public.staff_review_courier('${COURIER2}', 'approve', 'Sample ID and photo checked')`);
    const notes = await t.admin(`select 1 from public.notifications where user_id = '${COURIER}' and kind = 'courier_approved'`);
    expect(notes.length).toBe(1);
  });

  it("ID cards and courier details stay private", async () => {
    expect(await t.as(U.buyer, `select * from public.couriers`)).toEqual([]);
    expect((await t.as(COURIER, `select * from public.couriers`)).length).toBe(1);
    expect((await t.as(U.moderator, `select * from public.couriers`)).length).toBe(2);
  });
});

describe("a delivery from start to finish", () => {
  let orderId = "";
  let d = "";
  let sellerOrder = "";

  it("the job opens for couriers only after the seller starts preparing, with rounded areas", async () => {
    const order = await courierOrder([[LISTING.phone, 1]]);
    orderId = order.order_id;
    const row = await delivery(orderId);
    d = row.id as string;
    sellerOrder = row.seller_order_id as string;
    expect(row.status).toBe("waiting_payment");
    expect(await t.as(COURIER, `select * from public.courier_open_jobs()`)).toEqual([]);

    await t.pay(U.buyer, order.payment_id);
    expect(await t.as(COURIER, `select * from public.courier_open_jobs()`)).toEqual([]); // paid, but the seller hasn't started
    await expect(t.as(U.seller, `select public.seller_update_order_status('${sellerOrder}', 'shipped')`)).rejects.toThrow(/COURIER_DELIVERY/);
    await t.as(U.seller, `select public.seller_update_order_status('${sellerOrder}', 'processing')`);
    const jobs = await t.as<{ delivery_id: string; pickup_lat: string; fee_minor: string }>(COURIER, `select * from public.courier_open_jobs(${BOLE[0]}, ${BOLE[1]})`);
    expect(jobs.map((j) => j.delivery_id)).toEqual([d]);
    expect(Number(jobs[0].pickup_lat).toString()).toMatch(/^\d+(\.\d{1,2})?$/); // 2 decimals only (about 1 km)
    expect(Math.abs(Number(jobs[0].pickup_lat) - BOLE[0])).toBeLessThan(0.01);
    // the buyer's exact pin is not visible to couriers yet
    expect(await t.as(COURIER, `select * from public.deliveries`)).toEqual([]);
  });

  it("the first courier to accept gets it; buyers and sellers can't take their own jobs", async () => {
    await expect(call(U.buyer, "courier_accept_job", d)).rejects.toThrow(/NOT_A_COURIER/);
    await call(COURIER, "courier_accept_job", d);
    await expect(call(COURIER2, "courier_accept_job", d)).rejects.toThrow(/JOB_TAKEN/);
    expect((await delivery(orderId)).courier_id).toBe(COURIER);
    expect((await t.as(COURIER, `select * from public.deliveries`)).length).toBe(1);
  });

  it("buyer and seller see the courier's card, never the full ID number", async () => {
    const [card] = await t.as<Record<string, string>>(U.buyer, `select * from public.delivery_courier_card('${d}')`);
    expect(card.full_name).toBe("Kebede Courier");
    expect(card.id_last4).toBe("6789");
    expect(card).not.toHaveProperty("id_number");
    expect(card.payout_account_number).toBe("0911 000 111");
    expect((await t.as(U.seller, `select * from public.delivery_courier_card('${d}')`)).length).toBe(1);
    expect(await t.as(COURIER2, `select * from public.delivery_courier_card('${d}')`)).toEqual([]);
    const [contacts] = await t.as<{ buyer_phone: string; pickup_note: string }>(COURIER, `select * from public.courier_job_contacts('${d}')`);
    expect(contacts.buyer_phone).toBe("+251911234567");
    expect(contacts.pickup_note).toBe("Shop 12, ground floor");
    expect(await t.as(COURIER2, `select * from public.courier_job_contacts('${d}')`)).toEqual([]);
  });

  it("the seller can't mark a courier order as shipped themselves", async () => {
    await expect(t.as(U.seller, `select public.seller_update_order_status('${sellerOrder}', 'shipped')`)).rejects.toThrow(/COURIER_DELIVERY/);
    await expect(t.as(U.seller, `select public.seller_update_order_status('${sellerOrder}', 'delivered')`)).rejects.toThrow(/COURIER_DELIVERY/);
  });

  it("live location: only the courier, at most every 10 seconds, seen by buyer and seller", async () => {
    await expect(t.as(COURIER2, `select public.courier_update_location('${d}', 9.0, 38.77)`)).rejects.toThrow(/DELIVERY_NOT_FOUND/);
    expect((await t.as<{ r: string }>(COURIER, `select public.courier_update_location('${d}', 9.0, 38.77) as r`))[0].r).toBe("saved");
    expect((await t.as<{ r: string }>(COURIER, `select public.courier_update_location('${d}', 9.01, 38.77) as r`))[0].r).toBe("too_soon");
    const [seen] = await t.as<{ last_lat: number }>(U.buyer, `select last_lat from public.deliveries where id = '${d}'`);
    expect(Number(seen.last_lat)).toBe(9.0);
  });

  it("pickup needs both the seller and the courier", async () => {
    await expect(call(COURIER, "courier_mark_arrived", d)).rejects.toThrow(/NOT_NOW/);
    expect((await t.as<{ r: string }>(COURIER, `select public.courier_confirm_pickup('${d}') as r`))[0].r).toBe("accepted");
    await expect(call(COURIER2, "seller_hand_over", d)).rejects.toThrow(/DELIVERY_NOT_FOUND/);
    expect((await t.as<{ r: string }>(U.seller, `select public.seller_hand_over('${d}') as r`))[0].r).toBe("picked_up");
    const [so] = await t.admin<{ status: string }>(`select status from public.seller_orders where id = '${sellerOrder}'`);
    expect(so.status).toBe("shipped");
    await expect(call(COURIER, "courier_release_job", d)).rejects.toThrow(/TOO_LATE/);
  });

  it("arrived → buyer confirms → courier confirms the fee → completed", async () => {
    await call(COURIER, "courier_mark_arrived", d);
    await expect(call(COURIER2, "buyer_confirm_delivery", d)).rejects.toThrow(/DELIVERY_NOT_FOUND/);
    await call(U.buyer, "buyer_confirm_delivery", d);
    let row = await delivery(orderId);
    expect(row.status).toBe("delivered");
    expect(row.last_lat).toBeNull(); // location is cleared when delivered
    const [so] = await t.admin<{ status: string }>(`select status from public.seller_orders where id = '${sellerOrder}'`);
    expect(so.status).toBe("completed");
    expect((await t.as<{ r: string }>(COURIER, `select public.courier_update_location('${d}', 9.0, 38.77) as r`))[0].r).toBe("stopped");

    await call(COURIER, "courier_confirm_fee", d);
    row = await delivery(orderId);
    expect(row.status).toBe("completed");
    const [c] = await t.admin<{ deliveries_done: number }>(`select deliveries_done from public.couriers where user_id = '${COURIER}'`);
    expect(c.deliveries_done).toBe(1);
  });

  it("buyer and seller rate the courier once each (and can change it), with an optional tip", async () => {
    await expect(t.as(COURIER2, `select public.rate_courier('${d}', 5)`)).rejects.toThrow(/DELIVERY_NOT_FOUND/);
    await expect(t.as(U.buyer, `select public.rate_courier('${d}', 6)`)).rejects.toThrow(/INVALID_RATING/);
    await t.as(U.buyer, `select public.rate_courier('${d}', 5, 'Fast and kind', 5000)`);
    await t.as(U.buyer, `select public.rate_courier('${d}', 4, 'Fast', 5000)`);
    await t.as(U.seller, `select public.rate_courier('${d}', 3)`);
    const [c] = await t.admin<{ rating_sum: number; rating_count: number }>(`select rating_sum, rating_count from public.couriers where user_id = '${COURIER}'`);
    expect([c.rating_sum, c.rating_count]).toEqual([7, 2]);
    const tipNote = await t.admin<{ body: string }>(`select body from public.notifications where user_id = '${COURIER}' and kind = 'courier_rated' order by created_at limit 1`);
    expect(tipNote[0].body).toMatch(/tip of 50\.00 ETB/);
    expect((await t.as(COURIER, `select * from public.courier_ratings`)).length).toBe(2);
    expect(await t.as(COURIER2, `select * from public.courier_ratings`)).toEqual([]);
  });
});

describe("when plans change", () => {
  it("a courier can give a job back before pickup; staff can take it away with a reason", async () => {
    const order = await courierOrder([[LISTING.phone, 1]]);
    await t.pay(U.buyer, order.payment_id);
    const row0 = await delivery(order.order_id);
    await t.as(U.seller, `select public.seller_update_order_status('${row0.seller_order_id}', 'processing')`);
    const d = row0.id as string;
    await call(COURIER, "courier_accept_job", d);
    await call(COURIER, "courier_release_job", d);
    expect((await delivery(order.order_id)).status).toBe("open");
    await call(COURIER2, "courier_accept_job", d);
    await expect(t.as(U.seller, `select public.staff_reopen_delivery('${d}', 'Courier not answering')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.moderator, `select public.staff_reopen_delivery('${d}', 'Courier not answering the phone')`);
    const row = await delivery(order.order_id);
    expect([row.status, row.courier_id]).toEqual(["open", null]);
    const log = await t.admin(`select 1 from public.admin_audit_log where action = 'delivery_reopened'`);
    expect(log.length).toBe(1);
  });

  it("cancelling an unpaid order cancels its delivery", async () => {
    const order = await courierOrder([[LISTING.phone, 1]]);
    await t.as(U.buyer, `select public.cancel_unpaid_order('${order.order_id}')`);
    expect((await delivery(order.order_id)).status).toBe("cancelled");
  });

  it("a suspended courier can't take jobs", async () => {
    await t.as(U.moderator, `select public.staff_review_courier('${COURIER2}', 'suspend', 'Many complaints from buyers')`);
    await expect(t.as(COURIER2, `select * from public.courier_open_jobs()`)).rejects.toThrow(/NOT_A_COURIER/);
    await expect(apply(COURIER2)).rejects.toThrow(/ALREADY_REVIEWED/);
  });
});
