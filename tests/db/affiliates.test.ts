// AFFILIATES — apply, admin approves, seller opens products, affiliate video, commission, payout
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

const apply = (who: string, handle = "hana_tok") =>
  t.as<{ s: string }>(who, `select public.affiliate_save_profile('${handle}', 'Hana Tok', 'I review phones', 'https://tiktok.com/@hana_tok',
    'telebirr', null, 'Hana Tadesse', '0911223344') as s`);
const live = async (on: boolean) =>
  t.as(U.admin, `select public.admin_update_affiliate_settings(${on}, 7, 5000, 'Testing the affiliate program')`);
const state = async (orderNumber: string) =>
  (await t.as<{ order_number: string; state: string; amount_minor: string }>(U.other, `select * from public.affiliate_my_commissions(50)`))
    .filter((r) => r.order_number === orderNumber)
    .map((r) => [r.state, Number(r.amount_minor)]);

let videoId = "";

describe("affiliate program", () => {
  it("is off by default; nobody can apply or open products then", async () => {
    const [p] = await t.as<{ live: boolean }>(null, `select * from public.affiliate_program()`);
    expect(p.live).toBe(false);
    await expect(apply(U.other)).rejects.toThrow(/PROGRAM_OFF/);
    await expect(t.as(U.seller, `select public.seller_set_affiliate_offer('${LISTING.phone}', 'percent', 1000, true)`)).rejects.toThrow(/PROGRAM_OFF/);
  });

  it("only the admin turns it on, and it needs platform payments", async () => {
    await expect(t.as(U.moderator, `select public.admin_update_affiliate_settings(true, 7, 5000, 'Testing the affiliate program')`)).rejects.toThrow(/NOT_ALLOWED/);
    await live(true);
    expect((await t.as<{ live: boolean }>(null, `select * from public.affiliate_program()`))[0].live).toBe(true);
    await t.admin(`update public.platform_settings set payment_mode = 'direct' where id`);
    expect((await t.as<{ live: boolean }>(null, `select * from public.affiliate_program()`))[0].live).toBe(false);
    await t.admin(`update public.platform_settings set payment_mode = 'platform' where id`);
  });

  it("people apply, the admin approves", async () => {
    expect((await apply(U.other))[0].s).toBe("pending");
    await expect(apply(U.buyer, "hana_tok")).rejects.toThrow(/HANDLE_TAKEN/);
    await expect(apply(U.buyer, "Bad Handle!")).rejects.toThrow(/BAD_HANDLE/);
    // payout details are private
    expect(await t.as(U.buyer, `select * from public.affiliates`)).toEqual([]);
    expect(await t.as(null, `select * from public.affiliate_public('hana_tok')`)).toEqual([]); // not approved yet
    await expect(t.as(U.other, `select public.admin_review_affiliate('${U.other}', 'approved', 'Looks like a real creator')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.admin, `select public.admin_review_affiliate('${U.other}', 'approved', 'Looks like a real creator')`);
    const [pub] = await t.as<{ display_name: string }>(null, `select * from public.affiliate_public('HANA_TOK')`);
    expect(pub.display_name).toBe("Hana Tok");
    await expect(apply(U.other, "new_name")).rejects.toThrow(/HANDLE_LOCKED/);
    const notes = await t.admin<{ kind: string }>(`select kind from public.notifications where user_id = '${U.other}' and kind like 'affiliate%'`);
    expect(notes.map((n) => n.kind)).toContain("affiliate_approved");
  });

  it("sellers open products with a percent or fixed commission", async () => {
    await expect(t.as(U.other, `select public.seller_set_affiliate_offer('${LISTING.phone}', 'percent', 1000, true)`)).rejects.toThrow(/LISTING_NOT_FOUND/);
    await expect(t.as(U.seller, `select public.seller_set_affiliate_offer('${LISTING.phone}', 'percent', 6000, true)`)).rejects.toThrow(/BAD_COMMISSION/);
    await expect(t.as(U.seller, `select public.seller_set_affiliate_offer('${LISTING.phone}', 'fixed', 100000, true)`)).rejects.toThrow(/BAD_COMMISSION/);
    await t.as(U.seller, `select public.seller_set_affiliate_offer('${LISTING.phone}', 'percent', 1000, true)`); // 10%
    const list = await t.as<{ title: string }>(U.other, `select * from public.affiliate_offer_list('phone')`);
    expect(list.map((l) => l.title)).toEqual(["Phone X 128 GB"]);
  });

  it("affiliate submits a video; it waits for the store owner", async () => {
    await expect(t.as(U.buyer, `select public.affiliate_submit_video('youtube', 'dQw4w9WgXcQ', false, 'Phone X review', null, null, array['${LISTING.phone}']::uuid[])`))
      .rejects.toThrow(/NOT_AN_AFFILIATE/);
    await expect(t.as(U.other, `select public.affiliate_submit_video('youtube', 'dQw4w9WgXcQ', false, 'Ebook', null, null, array['${LISTING.ebook}']::uuid[])`))
      .rejects.toThrow(/NOT_OPEN_FOR_AFFILIATES/);
    const [v] = await t.as<{ id: string }>(U.other,
      `select public.affiliate_submit_video('youtube', 'dQw4w9WgXcQ', false, 'Phone X review', null, null, array['${LISTING.phone}']::uuid[]) as id`);
    videoId = v.id;
    expect(await t.as(null, `select id from public.video_feed(30, 0)`)).not.toContainEqual({ id: videoId });
    expect((await t.as(U.other, `select status from public.store_videos where id = '${videoId}'`))[0]).toEqual({ status: "pending" });
    await expect(t.as(U.other, `select public.seller_review_affiliate_video('${videoId}', true, null)`)).rejects.toThrow(/VIDEO_NOT_FOUND/);
    await expect(t.as(U.seller, `select public.seller_review_affiliate_video('${videoId}', false, 'no')`)).rejects.toThrow(/NOTE_REQUIRED/);
    await t.as(U.seller, `select public.seller_review_affiliate_video('${videoId}', true, null)`);
    const feed = await t.as<{ id: string; affiliate_handle_out: string }>(null, `select id, affiliate_handle_out from public.video_feed(30, 0, null, null, false, null, 'hana_tok')`);
    expect(feed).toEqual([{ id: videoId, affiliate_handle_out: "hana_tok" }]);
  });

  it("a buyer who watched buys → commission waits → completed → admin pays", async () => {
    const o = await t.placeOrder(U.buyer, [[LISTING.phone, 2], [LISTING.tea, 1]]);
    // someone else can't attach it; an old visit doesn't count
    expect((await t.as<{ n: number }>(U.other, `select public.set_order_affiliate('${o.order_id}', 'hana_tok', now()) as n`))[0].n).toBe(0);
    expect((await t.as<{ n: number }>(U.buyer, `select public.set_order_affiliate('${o.order_id}', 'hana_tok', now() - interval '8 days') as n`))[0].n).toBe(0);
    // only the phone is tagged in an approved video; the tea is not
    expect((await t.as<{ n: number }>(U.buyer, `select public.set_order_affiliate('${o.order_id}', 'hana_tok', now() - interval '2 days', '${videoId}') as n`))[0].n).toBe(1);
    expect((await t.as<{ n: number }>(U.buyer, `select public.set_order_affiliate('${o.order_id}', 'hana_tok', now()) as n`))[0].n).toBe(0); // once
    await t.pay(U.buyer, o.payment_id);
    expect(await state(o.order_number)).toEqual([["waiting", 20000]]); // 10% of 2,000 birr
    const sellerView = await t.as<{ affiliate_handle: string; state: string }>(U.seller, `select affiliate_handle, state from public.seller_affiliate_commissions(10)`);
    expect(sellerView).toEqual([{ affiliate_handle: "hana_tok", state: "waiting" }]);
    await expect(t.as(U.buyer, `select * from public.affiliate_commissions`)).rejects.toThrow(/permission denied/);
    expect(await t.as(U.admin, `select * from public.admin_affiliate_payouts()`)).toEqual([]);

    const so = (await t.admin<{ id: string }>(`select id from public.seller_orders where order_id = '${o.order_id}' and store_id = '${STORE.phones}'`))[0].id;
    await t.as(U.seller, `select public.seller_update_order_status('${so}', 'shipped', 'Bole Express')`);
    await t.as(U.buyer, `select public.buyer_confirm_received('${so}')`);
    expect(await state(o.order_number)).toEqual([["payable", 20000]]);
    const [owed] = await t.as<{ amount_minor: string; payout_account_number: string }>(U.admin, `select * from public.admin_affiliate_payouts()`);
    expect(Number(owed.amount_minor)).toBe(20000);
    expect(owed.payout_account_number).toBe("0911223344");
    await expect(t.as(U.admin, `select public.admin_mark_affiliate_paid('${U.other}', '', 'Paid by telebirr')`)).rejects.toThrow(/REFERENCE_REQUIRED/);
    await t.as(U.admin, `select public.admin_mark_affiliate_paid('${U.other}', 'TB123456', 'Paid by telebirr')`);
    expect(await state(o.order_number)).toEqual([["paid", 20000]]);
    await expect(t.as(U.admin, `select public.admin_mark_affiliate_paid('${U.other}', 'TB1', 'Paid again by mistake')`)).rejects.toThrow(/NOTHING_OWED/);
  });

  it("a dispute holds the commission and a refund cancels it", async () => {
    await t.as(U.seller, `select public.seller_set_affiliate_offer('${LISTING.phone}', 'fixed', 5000, true)`); // 50 birr per item
    const o = await t.placeOrder(U.buyer, [[LISTING.phone, 1]]);
    await t.as(U.buyer, `select public.set_order_affiliate('${o.order_id}', 'hana_tok', now())`);
    await t.pay(U.buyer, o.payment_id);
    const so = (await t.admin<{ id: string }>(`select id from public.seller_orders where order_id = '${o.order_id}'`))[0].id;
    await t.as(U.seller, `select public.seller_update_order_status('${so}', 'shipped', 'Bole Express')`);
    await t.as(U.buyer, `select public.buyer_confirm_received('${so}')`);
    const mine = async () => (await t.as<{ order_number: string; state: string; amount_minor: string }>(U.other, `select * from public.affiliate_my_commissions(50)`))
      .filter((r) => r.order_number === o.order_number).map((r) => [r.state, Number(r.amount_minor)]);
    expect(await mine()).toEqual([["payable", 5000]]);
    const [d] = await t.as<{ id: string }>(U.buyer, `select public.open_dispute('${so}', 'damaged', 'The screen was cracked on arrival', 50000) as id`);
    expect(await mine()).toEqual([["waiting", 5000]]);
    await t.as(U.seller, `select public.seller_answer_dispute('${d.id}', 50000, 'Sorry, here is a refund')`);
    expect(await mine()).toEqual([["cancelled", 5000]]);
  });

  it("turning the program off hides affiliate videos and stops new commissions", async () => {
    await live(false);
    expect(await t.as(null, `select id from public.video_feed(30, 0, null, null, false, null, 'hana_tok')`)).toEqual([]);
    expect(await t.as(null, `select * from public.affiliate_public('hana_tok')`)).toEqual([]);
    const o = await t.placeOrder(U.buyer, [[LISTING.phone, 1]]);
    expect((await t.as<{ n: number }>(U.buyer, `select public.set_order_affiliate('${o.order_id}', 'hana_tok', now()) as n`))[0].n).toBe(0);
    await live(true);
  });

  it("the affiliate can't promote their own store, and can withdraw a video", async () => {
    await t.as(U.other, `select public.seller_set_affiliate_offer('${LISTING.tea}', 'percent', 500, true)`);
    await expect(t.as(U.other, `select public.affiliate_submit_video('youtube', 'abcdefghijk', false, 'My tea', null, null, array['${LISTING.tea}']::uuid[])`))
      .rejects.toThrow(/OWN_STORE/);
    await expect(t.as(U.other, `select public.affiliate_submit_video('youtube', 'abcdefghijk', false, 'Two stores', null, null, array['${LISTING.tea}', '${LISTING.phone}']::uuid[])`))
      .rejects.toThrow(/ONE_STORE_PER_VIDEO/);
    await t.as(U.other, `select public.affiliate_delete_video('${videoId}')`);
    expect(await t.admin(`select id from public.store_videos where id = '${videoId}'`)).toEqual([]);
  });
});
