// ACCOUNTS FOR THE MOBILE APP — seller type, private business details and account deletion (migration 0046).
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

describe("individual and business sellers", () => {
  it("existing stores start as individual sellers", async () => {
    const rows = await t.as<{ seller_type: string }>(null, `select seller_type from public.stores where id = '${STORE.phones}'`);
    expect(rows[0].seller_type).toBe("individual");
  });

  it("the owner can save business details, which makes the store a business seller", async () => {
    await t.as(U.seller, `select public.seller_save_business_details('${STORE.phones}', 'Selam Phones PLC', '0012345678', 'AA/123/2024', 'Bole, Addis Ababa')`);
    const [s] = await t.as<{ seller_type: string }>(null, `select seller_type from public.stores where id = '${STORE.phones}'`);
    expect(s.seller_type).toBe("business");
    const [d] = await t.as<{ tin_number: string }>(U.seller, `select tin_number from public.store_business_details where store_id = '${STORE.phones}'`);
    expect(d.tin_number).toBe("0012345678");
  });

  it("business details stay private: other people and visitors can't read them", async () => {
    expect(await t.as(U.buyer, `select * from public.store_business_details`)).toHaveLength(0);
    await expect(t.as(null, `select * from public.store_business_details`)).rejects.toThrow();
    expect(await t.as(U.moderator, `select * from public.store_business_details`)).toHaveLength(1);
  });

  it("nobody else can save details for a store, and a bad TIN is refused", async () => {
    await expect(t.as(U.buyer, `select public.seller_save_business_details('${STORE.phones}', 'Fake PLC', null, null, null)`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.other, `select public.seller_save_business_details('${STORE.tea}', 'Tea PLC', '123', null, null)`)).rejects.toThrow();
    await expect(t.as(U.seller, `insert into public.store_business_details (store_id, legal_name) values ('${STORE.tea}', 'Hijack PLC')`)).rejects.toThrow();
  });

  it("the owner can switch back to individual, and only on their own store", async () => {
    await t.as(U.seller, `update public.stores set seller_type = 'individual' where id = '${STORE.phones}'`);
    await t.as(U.buyer, `update public.stores set seller_type = 'business' where id = '${STORE.tea}'`);
    const rows = await t.admin<{ id: string; seller_type: string }>(`select id, seller_type from public.stores order by id`);
    expect(rows.map((r) => r.seller_type)).toEqual(["individual", "individual"]);
    await expect(t.as(U.seller, `update public.stores set seller_type = 'company' where id = '${STORE.phones}'`)).rejects.toThrow();
  });
});

describe("account deletion", () => {
  it("a visitor can't ask, and a person sees nothing before asking", async () => {
    await expect(t.as(null, `select public.request_account_deletion('bye')`)).rejects.toThrow();
    const [r] = await t.as<{ status: string | null; blockers: string[] }>(U.buyer, `select * from public.my_account_deletion()`);
    expect(r.status).toBeNull();
    expect(r.blockers).toEqual([]);
  });

  it("a buyer with a paid order can still ask, and is told what has to finish first", async () => {
    await t.paidOrder(U.buyer, [[LISTING.tea, 1]]);
    const [r] = await t.as<{ b: string[] }>(U.buyer, `select public.request_account_deletion('Not using it') as b`);
    expect(r.b).toEqual(["open_orders"]);
    const [mine] = await t.as<{ status: string }>(U.buyer, `select * from public.my_account_deletion()`);
    expect(mine.status).toBe("pending");
    const n = await t.as(U.buyer, `select id from public.notifications where kind = 'account_deletion'`);
    expect(n).toHaveLength(1);
  });

  it("people can't see other people's requests; admins can", async () => {
    expect(await t.as(U.other, `select * from public.account_deletion_requests`)).toHaveLength(0);
    expect(await t.as(U.moderator, `select * from public.account_deletion_requests`)).toHaveLength(0);
    expect(await t.as(U.admin, `select * from public.account_deletion_requests`)).toHaveLength(1);
    await expect(t.as(U.moderator, `select * from public.admin_account_deletions()`)).rejects.toThrow(/NOT_ALLOWED/);
    const list = await t.as<{ email: string; blockers: string[] }>(U.admin, `select * from public.admin_account_deletions()`);
    expect(list[0].email).toBe("buyer@test.local");
  });

  it("a person can't write the request table directly", async () => {
    await expect(t.as(U.buyer, `update public.account_deletion_requests set scheduled_for = now() - interval '1 day'`)).rejects.toThrow();
  });

  it("the person can cancel, and ask again", async () => {
    await t.as(U.buyer, `select public.cancel_account_deletion()`);
    const [r] = await t.as<{ status: string }>(U.buyer, `select * from public.my_account_deletion()`);
    expect(r.status).toBe("cancelled");
  });

  it("staff can't complete it during the 14-day grace period, or while orders are open", async () => {
    await t.as(U.other, `select public.request_account_deletion(null)`);
    await expect(t.as(U.admin, `select public.admin_complete_account_deletion('${U.other}', 'Requested by the owner')`)).rejects.toThrow(/GRACE_PERIOD_NOT_OVER/);
    await t.admin(`update public.account_deletion_requests set scheduled_for = now() - interval '1 minute' where user_id = '${U.other}'`);
    // The buyer's paid order is with the Tea Shop, which "other" owns
    await expect(t.as(U.admin, `select public.admin_complete_account_deletion('${U.other}', 'Requested by the owner')`)).rejects.toThrow(/open_seller_orders/);
    await expect(t.as(U.moderator, `select public.admin_complete_account_deletion('${U.other}', 'Requested by the owner')`)).rejects.toThrow(/NOT_ALLOWED/);
  });

  it("completing it removes personal data but keeps the order records", async () => {
    await t.admin(`update public.seller_orders set status = 'completed' where store_id = '${STORE.tea}'`);
    await t.admin(`insert into public.wishlist_items (user_id, listing_id) values ('${U.other}', '${LISTING.phone}')`);
    await t.as(U.admin, `select public.admin_complete_account_deletion('${U.other}', 'Requested by the owner')`);

    const [p] = await t.admin<{ display_name: string; phone: string | null; suspended_at: string | null }>(
      `select display_name, phone, suspended_at from public.profiles where id = '${U.other}'`,
    );
    expect(p.display_name).toBe("Deleted user");
    expect(p.phone).toBeNull();
    expect(p.suspended_at).not.toBeNull();
    const [s] = await t.admin<{ status: string }>(`select status from public.stores where id = '${STORE.tea}'`);
    expect(s.status).toBe("suspended");
    const [l] = await t.admin<{ status: string }>(`select status from public.listings where id = '${LISTING.tea}'`);
    expect(l.status).toBe("removed");
    expect(await t.admin(`select 1 from public.wishlist_items where user_id = '${U.other}'`)).toHaveLength(0);
    // The buyer's order with that store is still there
    expect(await t.admin(`select 1 from public.seller_orders where store_id = '${STORE.tea}'`)).toHaveLength(1);
    const [req] = await t.admin<{ status: string }>(`select status from public.account_deletion_requests where user_id = '${U.other}'`);
    expect(req.status).toBe("completed");
    const log = await t.admin(`select 1 from public.admin_audit_log where action = 'user.delete' and target_id = '${U.other}'`);
    expect(log).toHaveLength(1);
  });

  it("a buyer's own name and address are removed from their orders", async () => {
    await t.as(U.buyer, `select public.request_account_deletion(null)`);
    await t.admin(`update public.account_deletion_requests set scheduled_for = now() - interval '1 minute' where user_id = '${U.buyer}'`);
    await t.as(U.admin, `select public.admin_complete_account_deletion('${U.buyer}', 'Requested by the owner')`);
    const orders = await t.admin<{ contact_name: string; contact_phone: string; ship_address: string | null }>(
      `select contact_name, contact_phone, ship_address from public.orders where buyer_id = '${U.buyer}'`,
    );
    expect(orders.length).toBeGreaterThan(0);
    for (const o of orders) expect([o.contact_name, o.contact_phone, o.ship_address]).toEqual(["Deleted user", "", null]);
  });

  it("staff accounts must lose their role first", async () => {
    const [r] = await t.as<{ b: string[] }>(U.support, `select public.request_account_deletion(null) as b`);
    expect(r.b).toEqual(["staff_role"]);
  });
});
