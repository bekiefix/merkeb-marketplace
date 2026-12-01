// PEOPLE RULES — private messages, support tickets, staff powers and suspended accounts.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

describe("private messages", () => {
  let conversation = "";
  beforeAll(async () => {
    const [c] = await t.as<{ id: string }>(U.buyer, `select public.start_conversation('${STORE.phones}') as id`);
    conversation = c.id;
    await t.as(U.buyer, `select public.send_message('${conversation}', 'Is the phone still available?')`);
  });

  it("the buyer and the seller can read it", async () => {
    expect(await t.as(U.buyer, `select id from public.messages where conversation_id = '${conversation}'`)).toHaveLength(1);
    expect(await t.as(U.seller, `select id from public.messages where conversation_id = '${conversation}'`)).toHaveLength(1);
  });

  it("nobody else can read it or write into it — not even support staff", async () => {
    expect(await t.as(U.other, `select id from public.messages where conversation_id = '${conversation}'`)).toHaveLength(0);
    expect(await t.as(U.support, `select id from public.messages where conversation_id = '${conversation}'`)).toHaveLength(0);
    await expect(t.as(U.other, `select public.send_message('${conversation}', 'Hi, I am not part of this')`)).rejects.toThrow();
    await expect(t.as(U.buyer, `insert into public.messages (conversation_id, sender_id, sender_role, body) values ('${conversation}', '${U.seller}', 'seller', 'Pay me on Telebirr')`)).rejects.toThrow();
  });

  it("photos from another conversation can't be attached", async () => {
    await expect(
      t.as(U.buyer, `select public.send_message('${conversation}', 'look', null, null, 'dddddddd-0000-0000-0000-000000000000/other.webp')`),
    ).rejects.toThrow(/INVALID_ATTACHMENT/);
  });

  it("after blocking, nobody can send more messages", async () => {
    await t.as(U.seller, `select public.set_conversation_blocked('${conversation}', true)`);
    await expect(t.as(U.buyer, `select public.send_message('${conversation}', 'Hello?')`)).rejects.toThrow(/BLOCKED/);
    await expect(t.as(U.buyer, `select public.set_conversation_blocked('${conversation}', false)`)).rejects.toThrow();
  });
});

describe("support tickets", () => {
  let ticket = "";
  beforeAll(async () => {
    const [r] = await t.as<{ id: string }>(
      U.buyer,
      `select public.create_support_ticket('delivery', 'My order is late', 'It has been 5 days since I paid.', null) as id`,
    );
    ticket = r.id;
  });

  it("the customer and support staff see it; other customers don't", async () => {
    expect(await t.as(U.buyer, `select id from public.support_tickets where id = '${ticket}'`)).toHaveLength(1);
    expect(await t.as(U.support, `select id from public.support_tickets where id = '${ticket}'`)).toHaveLength(1);
    expect(await t.as(U.other, `select id from public.support_tickets where id = '${ticket}'`)).toHaveLength(0);
    expect(await t.as(U.seller, `select id from public.support_tickets where id = '${ticket}'`)).toHaveLength(0);
  });

  it("internal staff notes are never shown to the customer", async () => {
    await t.as(U.support, `select public.add_support_note('${ticket}', 'Customer seems genuine, check courier')`);
    expect(await t.as(U.buyer, `select id from public.support_messages where ticket_id = '${ticket}' and is_internal`)).toHaveLength(0);
    expect(await t.as(U.support, `select id from public.support_messages where ticket_id = '${ticket}' and is_internal`)).toHaveLength(1);
  });

  it("customers can't write staff replies or notes", async () => {
    await expect(t.as(U.buyer, `select public.add_support_note('${ticket}', 'I am staff now')`)).rejects.toThrow();
  });
});

describe("staff powers", () => {
  it("normal people can't use admin tools", async () => {
    await expect(t.as(U.buyer, `select * from public.admin_dashboard_stats()`)).rejects.toThrow();
    await expect(t.as(U.buyer, `select public.admin_set_user_suspended('${U.other}', true, 'I do not like them')`)).rejects.toThrow();
    await expect(t.as(U.seller, `insert into public.user_roles (user_id, role) values ('${U.seller}', 'admin')`)).rejects.toThrow();
  });

  it("moderators can't suspend accounts; admins need a reason and can't suspend themselves or staff", async () => {
    await expect(t.as(U.moderator, `select public.admin_set_user_suspended('${U.other}', true, 'Selling fake phones')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.admin, `select public.admin_set_user_suspended('${U.other}', true, 'no')`)).rejects.toThrow(/REASON_REQUIRED/);
    await expect(t.as(U.admin, `select public.admin_set_user_suspended('${U.admin}', true, 'Testing myself')`)).rejects.toThrow(/CANNOT_SUSPEND_SELF/);
    await expect(t.as(U.admin, `select public.admin_set_user_suspended('${U.support}', true, 'Testing staff')`)).rejects.toThrow(/CANNOT_SUSPEND_STAFF/);
  });

  it("a suspended account can't buy, sell or message — and gets back in after restoring", async () => {
    await t.setCart(U.other, [[LISTING.phone, 1]]);
    await t.as(U.admin, `select public.admin_set_user_suspended('${U.other}', true, 'Spam messages to buyers')`);

    await expect(t.as(U.other, `select * from public.place_order('Tigist', '+251911234567', 'Addis', 'Bole')`)).rejects.toThrow(/ACCOUNT_SUSPENDED/);
    await expect(t.as(U.other, `select public.start_conversation('${STORE.phones}')`)).rejects.toThrow();
    await expect(t.as(U.other, `update public.listings set title = 'Cheap tea!!' where id = '${LISTING.tea}'`)).rejects.toThrow();

    await t.as(U.admin, `select public.admin_set_user_suspended('${U.other}', false, 'Warning given to the user')`);
    await expect(t.as(U.other, `select public.start_conversation('${STORE.phones}')`)).resolves.toHaveLength(1);
  });

  it("each action was written to the audit log", async () => {
    const rows = await t.admin<{ action: string }>(`select action from public.admin_audit_log order by id`);
    expect(rows.map((r) => r.action)).toEqual(["user.suspend", "user.unsuspend"]);
  });
});
