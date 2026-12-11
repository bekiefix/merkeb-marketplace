// PHONE NOTIFICATIONS — people manage only their own push addresses; new
// notifications and chat messages are queued; only the server (with its
// secret) can read the queue and the addresses.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, STORE, U, type TestDb } from "./harness";

let t: TestDb;
const SECRET = "test-server-secret-0123456789-abcdefghijklmnop";
const KEY = "B" + "x".repeat(86);
const AUTH = "a".repeat(22);
const ep = (n: string) => `https://fcm.googleapis.com/fcm/send/${n}`;
const save = (user: string, endpoint: string) =>
  t.as(user, `select public.save_push_subscription('${endpoint}', '${KEY}', '${AUTH}')`);
type Row = { notification_id: string; kind: string; title: string; body: string; link: string; language: string; endpoint: string };
const take = (who: string | null, secret = SECRET) => t.as<Row>(who, `select * from public.server_take_push_batch('${secret}', 50)`);
const notify = (user: string, title: string) =>
  t.admin(`select private.notify('${user}', 'support_reply', '${title}', 'body text', '/help/tickets')`);

beforeAll(async () => {
  t = await createTestDatabase();
  await t.admin(`select private.set_payment_server_secret('${SECRET}')`);
});

describe("saving push addresses", () => {
  it("a signed-in person can save and see only their own", async () => {
    await save(U.buyer, ep("buyer-phone"));
    await save(U.seller, ep("seller-phone"));
    expect(await t.as(U.buyer, `select endpoint from public.push_subscriptions`)).toEqual([{ endpoint: ep("buyer-phone") }]);
    expect(await t.as(U.other, `select endpoint from public.push_subscriptions`)).toEqual([]);
  });

  it("visitors can't save, and nobody can write the table directly", async () => {
    await expect(t.as(null, `select public.save_push_subscription('${ep("x")}', '${KEY}', '${AUTH}')`)).rejects.toThrow();
    await expect(t.as(U.buyer, `insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ('${U.other}', '${ep("y")}', '${KEY}', '${AUTH}')`)).rejects.toThrow();
    await expect(t.as(U.buyer, `delete from public.push_subscriptions`)).rejects.toThrow();
  });

  it("refuses broken addresses", async () => {
    await expect(t.as(U.buyer, `select public.save_push_subscription('http://x.test', '${KEY}', '${AUTH}')`)).rejects.toThrow(/INVALID_SUBSCRIPTION/);
    await expect(t.as(U.buyer, `select public.save_push_subscription('${ep("z")}', 'bad', '${AUTH}')`)).rejects.toThrow(/INVALID_SUBSCRIPTION/);
  });

  it("a phone used by someone else moves to the new person; at most 10 per person", async () => {
    await save(U.other, ep("shared"));
    await save(U.buyer, ep("shared"));
    expect((await t.admin<{ user_id: string }>(`select user_id from public.push_subscriptions where endpoint = '${ep("shared")}'`))[0].user_id).toBe(U.buyer);
    for (let i = 0; i < 12; i++) await save(U.other, ep(`other-${i}`));
    expect(Number((await t.admin<{ n: string }>(`select count(*) n from public.push_subscriptions where user_id = '${U.other}'`))[0].n)).toBe(10);
  });

  it("you can only remove your own", async () => {
    await t.as(U.other, `select public.delete_push_subscription('${ep("buyer-phone")}')`);
    expect(await t.admin(`select 1 from public.push_subscriptions where endpoint = '${ep("buyer-phone")}'`)).toHaveLength(1);
    await t.as(U.other, `select public.delete_push_subscription('${ep("other-11")}')`);
    expect(await t.admin(`select 1 from public.push_subscriptions where endpoint = '${ep("other-11")}'`)).toHaveLength(0);
  });
});

describe("the queue", () => {
  it("nobody can read it without the server secret", async () => {
    await expect(take(U.buyer, "guess")).rejects.toThrow(/NOT_ALLOWED/);
    await expect(take(null, "")).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.buyer, `select * from private.push_outbox`)).rejects.toThrow();
  });

  it("a new notification goes to every phone of that person, once", async () => {
    await take(null); // empty the queue
    await notify(U.buyer, 'Support replied');
    const rows = await take(null);
    expect(rows.map((r) => r.endpoint).sort()).toEqual([ep("buyer-phone"), ep("shared")]);
    expect(rows[0]).toMatchObject({ kind: "support_reply", title: "Support replied", link: "/help/tickets" });
    expect(await take(null)).toEqual([]); // taken out of the queue
  });

  it("people without a phone address are not queued", async () => {
    await notify(U.admin, 'Nothing to push');
    expect(await take(null)).toEqual([]);
  });

  it("notifications read before sending are skipped", async () => {
    await notify(U.buyer, 'Already seen');
    await t.admin(`update public.notifications set read_at = now() where title = 'Already seen'`);
    expect(await take(null)).toEqual([]);
  });

  it("a chat message is pushed to the other person (not the sender), one per conversation", async () => {
    const [c] = await t.as<{ id: string }>(U.buyer, `select public.start_conversation('${STORE.phones}') as id`);
    await t.as(U.buyer, `select public.send_message('${c.id}', 'Is the phone still available?')`);
    await t.as(U.buyer, `select public.send_message('${c.id}', 'And the price?')`);
    const rows = await take(null);
    expect(rows.map((r) => r.endpoint)).toEqual([ep("seller-phone")]);
    expect(rows[0]).toMatchObject({ kind: "message_new", body: "Is the phone still available?", link: `/messages/${c.id}` });

    await t.as(U.seller, `select public.send_message('${c.id}', 'Yes it is')`);
    const back = await take(null);
    expect(back.map((r) => r.endpoint).sort()).toEqual([ep("buyer-phone"), ep("shared")]);
    expect(back[0].title).toBe("Phone Store");
  });

  it("the server can remove addresses the phone no longer accepts", async () => {
    await expect(t.as(U.buyer, `select public.server_drop_push_subscriptions('guess', array['${ep("shared")}'])`)).rejects.toThrow(/NOT_ALLOWED/);
    const [r] = await t.as<{ n: number }>(null, `select public.server_drop_push_subscriptions('${SECRET}', array['${ep("shared")}']) as n`);
    expect(r.n).toBe(1);
  });
});
