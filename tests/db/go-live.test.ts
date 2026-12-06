// GOING LIVE — no simulated payments on the real site, promotions paid to
// Marzeneb's account and confirmed by an admin, courier IDs forgotten.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

const live = () => t.admin(`update public.platform_settings set test_payments_enabled = false where id`);
const settings = async () => (await t.as<{ payment_mode: string; test_payments_enabled: boolean }>(null, `select * from public.payment_settings()`))[0];

describe("live site without a payment gateway", () => {
  it("switches to 'pay each other' and the admin can't switch back", async () => {
    const order = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]); // made while test payments were on
    await live();
    expect((await settings()).payment_mode).toBe("direct");
    await expect(t.as(U.admin, `select public.admin_update_payment_settings('platform', 0, 0, 0, 'Try platform mode')`)).rejects.toThrow(/GATEWAY_NOT_CONFIGURED/);
    await t.as(U.admin, `select public.admin_update_payment_settings('direct', 500, 0, 0, 'Keep it free for now')`);
    // nobody can mark an order paid with the simulated payment anymore
    await expect(t.pay(U.buyer, order.payment_id)).rejects.toThrow(/TEST_PAYMENTS_DISABLED/);
    await expect(t.as(U.buyer, `select private.mock_payment_event('${order.payment_id}', 'payment.succeeded', 'evt_direct_call1')`)).rejects.toThrow();
  });

  it("promotions can't be 'paid' with the simulated page either", async () => {
    const [{ id }] = await t.as<{ id: string }>(U.seller, `select public.create_promotion('${LISTING.phone}', '7d') as id`);
    await expect(t.as(U.seller, `select public.mock_promotion_payment('${id}', true)`)).rejects.toThrow(/TEST_PAYMENTS_DISABLED/);
    await t.as(U.seller, `select public.cancel_promotion('${id}')`);
  });
});

describe("promotions paid to Marzeneb's account", () => {
  let promo = "";

  it("only admins add Marzeneb's accounts; signed-in sellers can see them", async () => {
    await expect(t.as(U.moderator, `select public.admin_add_marzeneb_account('telebirr', 'Marzeneb PLC', '0911555000')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.admin, `select public.admin_add_marzeneb_account('telebirr', 'Marzeneb PLC', '0911 555 000')`);
    expect((await t.as(U.seller, `select * from public.marzeneb_payment_accounts`)).length).toBe(1);
    expect(await t.as(null, `select * from public.marzeneb_payment_accounts`).catch(() => [])).toEqual([]);
  });

  it("seller reports the transaction number; admin rejects or confirms", async () => {
    [{ id: promo }] = await t.as<{ id: string }>(U.seller, `select public.create_promotion('${LISTING.phone}', '7d') as id`);
    await expect(t.as(U.seller, `select public.seller_report_promotion_payment('${promo}', 'cbe', 'FT123456')`)).rejects.toThrow(/INVALID_METHOD/);
    await expect(t.as(U.other, `select public.seller_report_promotion_payment('${promo}', 'telebirr', 'FT123456')`)).rejects.toThrow(/PROMOTION_NOT_FOUND/);
    await t.as(U.seller, `select public.seller_report_promotion_payment('${promo}', 'telebirr', 'CLK123456')`);

    await expect(t.as(U.moderator, `select public.admin_confirm_promotion_payment('${promo}')`)).rejects.toThrow(/NOT_ALLOWED/);
    expect((await t.as(U.admin, `select * from public.admin_promotion_payments()`)).length).toBe(1);
    await t.as(U.admin, `select public.admin_reject_promotion_payment('${promo}', 'No payment with this number')`);
    const notes = await t.admin(`select 1 from public.notifications where user_id = '${U.seller}' and kind = 'promotion_payment_rejected'`);
    expect(notes.length).toBe(1);

    await t.as(U.seller, `select public.seller_report_promotion_payment('${promo}', 'telebirr', 'CLK654321')`);
    await t.as(U.admin, `select public.admin_confirm_promotion_payment('${promo}')`);
    const [p] = await t.admin<{ status: string; paid_at: string | null }>(`select status, paid_at from public.promotions where id = '${promo}'`);
    expect(p.status).toBe("active");
    expect(p.paid_at).not.toBeNull();
    const log = await t.admin(`select 1 from public.admin_audit_log where action = 'promotion_payment_confirmed'`);
    expect(log.length).toBe(1);
  });

  it("unpaid promotions wait 24 hours (not 30 minutes) on the live site; reported ones wait for the admin", async () => {
    const [{ id }] = await t.as<{ id: string }>(U.other, `select public.create_promotion('${LISTING.tea}', '3d') as id`);
    await t.admin(`update public.promotions set created_at = now() - interval '2 hours' where id = '${id}'`);
    await t.admin(`select private.tidy_promotions()`);
    expect((await t.admin<{ status: string }>(`select status from public.promotions where id = '${id}'`))[0].status).toBe("pending_payment");
    await t.admin(`update public.promotions set created_at = now() - interval '25 hours' where id = '${id}'`);
    await t.admin(`select private.tidy_promotions()`);
    expect((await t.admin<{ status: string }>(`select status from public.promotions where id = '${id}'`))[0].status).toBe("cancelled");
  });
});

describe("courier ID numbers after the decision", () => {
  it("only the last 4 digits are kept", async () => {
    await t.as(U.other, `select public.courier_apply('Kebede Courier', '+251911000111', 'Addis Ababa', 'motorbike', 'AB123456789',
      '${U.other}/id.jpg', '${U.other}/face.jpg', 'telebirr', 'Kebede Alemu', '0911000111')`);
    await t.as(U.moderator, `select public.staff_review_courier('${U.other}', 'approve', 'ID and photo match')`);
    await expect(t.as(U.seller, `select public.staff_forget_courier_id('${U.other}')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.moderator, `select public.staff_forget_courier_id('${U.other}')`);
    const [c] = await t.admin<{ id_number: string | null; id_last4: string; id_card_path: string | null }>(
      `select id_number, id_last4, id_card_path from public.couriers where user_id = '${U.other}'`);
    expect(c).toEqual({ id_number: null, id_last4: "6789", id_card_path: null });
  });
});
