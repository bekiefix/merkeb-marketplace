// INVITE FRIENDS → POINTS → BIRR, milestones and competitions.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
  // U.other invited U.buyer
  await t.admin(`insert into public.referrals (referrer_id, referred_id, referred_name) values ('${U.other}', '${U.buyer}', 'Buyer B.')`);
});

const INVITER = U.other;
const balance = async (user: string) => (await t.as<{ s: { balance: number } }>(user, `select public.my_referral_summary() as s`))[0].s.balance;
const referral = async () => (await t.admin<{ status: string }>(`select status from public.referrals where referred_id = '${U.buyer}'`))[0].status;
async function completedOrder(buyer: string, items: [string, number][]) {
  const order = await t.paidOrder(buyer, items);
  await t.admin(`update public.seller_orders set status = 'completed', completed_at = now() where order_id = '${order.order_id}'`);
  return order;
}

describe("an invite counts", () => {
  it("only when the friend's completed order reaches the admin's minimum", async () => {
    await expect(t.as(U.moderator, `select public.admin_update_referral_program(true, 100, 0, 100, 20000, 500, 'Try')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.admin, `select public.admin_update_referral_program(true, 100, 50, 100, 150000, 500, 'Minimum 1,500 birr for this test')`);
    await completedOrder(U.buyer, [[LISTING.phone, 1]]); // 1,000 birr: below the minimum
    expect(await referral()).toBe("signed_up");

    await t.as(U.admin, `select public.admin_update_referral_program(true, 100, 50, 100, 20000, 500, 'Back to 200 birr')`);
    await completedOrder(U.buyer, [[LISTING.phone, 1]]);
    expect(await referral()).toBe("qualified");
    expect(await balance(U.buyer)).toBe(50); // welcome bonus for the friend
  });

  it("the inviter is paid only after their own first completed purchase", async () => {
    expect(await balance(INVITER)).toBe(0);
    const [s] = await t.as<{ s: { can_earn: boolean; waiting: number } }>(INVITER, `select public.my_referral_summary() as s`);
    expect(s.s).toMatchObject({ can_earn: false, waiting: 1 });
    await t.as(U.admin, `select public.admin_save_milestone(null, 1, 'points', 2000, null, true)`); // a test milestone at 1 invite
    await completedOrder(INVITER, [[LISTING.phone, 1]]);
    expect(await referral()).toBe("rewarded");
    expect(await balance(INVITER)).toBe(100 + 2000);
    const awards = await t.admin<{ status: string }>(`select status from public.referral_milestone_awards where user_id = '${INVITER}'`);
    expect(awards.map((a) => a.status)).toEqual(["given"]);
  });

  it("points are private", async () => {
    expect(await t.as(U.buyer, `select * from public.referral_points where user_id = '${INVITER}'`)).toEqual([]);
    await expect(t.as(U.buyer, `insert into public.referral_points (user_id, points, kind) values ('${U.buyer}', 99999, 'adjustment')`)).rejects.toThrow();
  });
});

describe("withdrawals", () => {
  const request = (user: string, pts: number) =>
    t.as<{ id: string }>(user, `select public.request_points_withdrawal(${pts}, 'telebirr', 'Other User', '0911 222 333') as id`);

  it("need the minimum and enough points; one at a time", async () => {
    await expect(request(U.buyer, 50)).rejects.toThrow(/BELOW_MINIMUM/);
    await expect(request(INVITER, 5000)).rejects.toThrow(/NOT_ENOUGH_POINTS/);
    const [{ id }] = await request(INVITER, 600);
    expect(await balance(INVITER)).toBe(2100 - 600);
    await expect(request(INVITER, 500)).rejects.toThrow(/WITHDRAWAL_PENDING/);
    const [w] = await t.admin<{ amount_minor: string }>(`select amount_minor from public.referral_withdrawals where id = '${id}'`);
    expect(Number(w.amount_minor)).toBe(60000); // 600 points × 1 birr

    await expect(t.as(U.moderator, `select public.admin_decide_withdrawal('${id}', 'rejected', 'Wrong number')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.admin, `select public.admin_decide_withdrawal('${id}', 'rejected', 'The telebirr number is not registered')`);
    expect(await balance(INVITER)).toBe(2100);
  });

  it("admin marks a payout as paid with the transfer reference", async () => {
    const [{ id }] = await request(INVITER, 1000);
    await t.as(U.admin, `select public.admin_decide_withdrawal('${id}', 'paid', 'CLK7788XYZ')`);
    await expect(t.as(U.admin, `select public.admin_decide_withdrawal('${id}', 'paid', 'again')`)).rejects.toThrow(/ALREADY_DECIDED/);
    expect(await balance(INVITER)).toBe(1100);
    const notes = await t.admin(`select 1 from public.notifications where user_id = '${INVITER}' and kind = 'referral_withdrawal'`);
    expect(notes.length).toBe(2);
  });
});

describe("milestone gifts, corrections and competitions", () => {
  it("gift milestones wait until the admin hands them over", async () => {
    await t.as(U.admin, `select public.admin_save_milestone(null, 2, 'gift', 0, 'Marzeneb T-shirt', true)`);
    await t.admin(`insert into public.referrals (referrer_id, referred_id, referred_name) values ('${INVITER}', '${U.support}', 'Support S.')`);
    await completedOrder(U.support, [[LISTING.phone, 1]]);
    const [a] = await t.admin<{ id: string; status: string; gift: string }>(`select id, status, gift from public.referral_milestone_awards where gift = 'Marzeneb T-shirt'`);
    expect([a.status, a.gift]).toEqual(["pending", "Marzeneb T-shirt"]);
    await t.as(U.admin, `select public.admin_mark_gift_given('${a.id}', 'Delivered in person')`);
  });

  it("admins can correct points with a reason", async () => {
    await expect(t.as(U.admin, `select public.admin_adjust_points('${U.buyer}', -1000, 'Too much')`)).rejects.toThrow(/NOT_ENOUGH_POINTS/);
    await t.as(U.admin, `select public.admin_adjust_points('${U.buyer}', 25, 'Apology for a late payout')`);
    expect(await balance(U.buyer)).toBe(75);
  });

  it("the competition board shows first name + initial and the count", async () => {
    const [{ id }] = await t.as<{ id: string }>(U.admin,
      `select public.admin_save_competition(null, 'December top inviters', now() - interval '1 day', now() + interval '30 days', array['5,000 birr', '2,000 birr', '1,000 birr'], null) as id`);
    const board = await t.as<{ place: string; display_name: string; invites: string; is_me: boolean }>(null, `select * from public.referral_leaderboard('${id}')`);
    expect(board.length).toBe(1);
    expect(Number(board[0].invites)).toBe(2);
    expect(board[0].display_name).not.toMatch(/@/);
    const mine = await t.as<{ is_me: boolean }>(INVITER, `select * from public.referral_leaderboard('${id}')`);
    expect(mine[0].is_me).toBe(true);
  });
});
