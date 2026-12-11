// LIVE MESSAGES (0050): the database sends a tiny signal (ids only) on each
// participant's private "inbox:<user id>" channel; only that person can
// listen; person-level blocks stop chats; shared products need no text.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
let conversation: string;
beforeAll(async () => {
  t = await createTestDatabase();
});

type Signal = { topic: string; event: string; payload: { conversation_id: string; message_id?: string }; private: boolean };
const signals = () => t.admin<Signal>(`select topic, event, payload, private from realtime.messages order by id`);
const clearSignals = () => t.admin(`delete from realtime.messages`);
// Like Supabase: joining a channel checks the policy with realtime.topic() set
// to that channel, then only that channel's messages are delivered.
const listenAs = async (who: string, topic: string) => {
  await t.admin(`select set_config('realtime.topic', '${topic}', false)`);
  return t.as<Signal>(who, `select topic, event, payload from realtime.messages where topic = realtime.topic()`);
};

describe("live messages", () => {
  it("a new message signals the buyer and the seller, with ids only", async () => {
    const [c] = await t.as<{ id: string }>(U.buyer, `select public.start_conversation('${STORE.phones}') as id`);
    conversation = c.id;
    await clearSignals();
    const [m] = await t.as<{ id: string }>(U.buyer, `select public.send_message('${conversation}', 'Is the phone still available?') as id`);

    const sent = await signals();
    expect(sent.map((s) => s.topic).sort()).toEqual([`inbox:${U.seller}`, `inbox:${U.buyer}`].sort());
    for (const s of sent) {
      expect(s.event).toBe("message");
      expect(s.private).toBe(true);
      expect(s.payload).toEqual({ conversation_id: conversation, message_id: m.id });
      expect(JSON.stringify(s.payload)).not.toContain("available"); // never the text
    }
  });

  it("reading a chat signals 'conversation' (for Seen); sending does not double-signal", async () => {
    await clearSignals();
    await t.as(U.seller, `select public.mark_conversation_read('${conversation}')`);
    const sent = await signals();
    expect(sent).toHaveLength(2);
    expect(sent.every((s) => s.event === "conversation" && s.payload.conversation_id === conversation)).toBe(true);

    await clearSignals();
    await t.as(U.seller, `select public.send_message('${conversation}', 'Yes, it is')`);
    expect((await signals()).map((s) => s.event)).toEqual(["message", "message"]);
  });

  it("blocking a chat signals both people", async () => {
    await clearSignals();
    await t.as(U.buyer, `select public.set_conversation_blocked('${conversation}', true)`);
    expect((await signals()).map((s) => s.event)).toEqual(["conversation", "conversation"]);
    await t.as(U.buyer, `select public.set_conversation_blocked('${conversation}', false)`);
  });

  it("people hear only their own inbox", async () => {
    await clearSignals();
    await t.as(U.buyer, `select public.send_message('${conversation}', 'Great')`);
    expect(await listenAs(U.buyer, `inbox:${U.buyer}`)).toHaveLength(1);
    expect(await listenAs(U.seller, `inbox:${U.seller}`)).toHaveLength(1);
    expect(await listenAs(U.other, `inbox:${U.buyer}`)).toHaveLength(0); // someone else's inbox
    expect(await listenAs(U.other, `inbox:${U.other}`)).toHaveLength(0); // not in this chat
    await expect(t.as(null, `select * from realtime.messages`)).rejects.toThrow(); // signed out
  });

  it("nobody can send signals themselves", async () => {
    await expect(
      t.as(U.other, `select realtime.send('{"conversation_id":"x"}'::jsonb, 'message', 'inbox:${U.buyer}', true)`),
    ).rejects.toThrow();
    await expect(t.as(U.other, `insert into realtime.messages (topic, extension) values ('inbox:${U.buyer}', 'broadcast')`)).rejects.toThrow();
    await expect(t.as(U.other, `select private.inbox_signal('${U.buyer}', 'message', '{}'::jsonb)`)).rejects.toThrow();
  });

  it("a message is still saved when Realtime is not available", async () => {
    await t.admin(`alter function realtime.send(jsonb, text, text, boolean) rename to send_off`);
    try {
      await clearSignals();
      await expect(t.as(U.buyer, `select public.send_message('${conversation}', 'Still there?')`)).resolves.toHaveLength(1);
      expect(await signals()).toHaveLength(0);
    } finally {
      await t.admin(`alter function realtime.send_off(jsonb, text, text, boolean) rename to send`);
    }
  });

  it("a product can be shared without text (its title becomes the text)", async () => {
    const [m] = await t.as<{ id: string }>(U.seller, `select public.send_message('${conversation}', '', '${LISTING.ebook}') as id`);
    const [row] = await t.as<{ body: string; listing_id: string }>(U.buyer, `select body, listing_id from public.messages where id = '${m.id}'`);
    expect(row.listing_id).toBe(LISTING.ebook);
    expect(row.body.length).toBeGreaterThan(0);
    // another store's product is not attached, so an empty message is refused
    await expect(t.as(U.seller, `select public.send_message('${conversation}', '', '${LISTING.tea}')`)).rejects.toThrow(/INVALID_MESSAGE/);
    await expect(t.as(U.seller, `select public.send_message('${conversation}', '  ')`)).rejects.toThrow(/INVALID_MESSAGE/);
  });

  it("person-level blocks stop sending and starting chats, both ways", async () => {
    await t.as(U.seller, `select public.set_user_block('${U.buyer}', true)`);
    await expect(t.as(U.buyer, `select public.send_message('${conversation}', 'Hello?')`)).rejects.toThrow(/BLOCKED/);
    await expect(t.as(U.seller, `select public.send_message('${conversation}', 'Hello?')`)).rejects.toThrow(/BLOCKED/);
    await expect(t.as(U.buyer, `select public.start_conversation('${STORE.phones}')`)).rejects.toThrow(/BLOCKED/);
    // the earlier messages stay readable for both
    expect((await t.as(U.buyer, `select id from public.messages where conversation_id = '${conversation}'`)).length).toBeGreaterThan(0);

    await t.as(U.seller, `select public.set_user_block('${U.buyer}', false)`);
    await expect(t.as(U.buyer, `select public.send_message('${conversation}', 'Hello again')`)).resolves.toHaveLength(1);
  });

  it("outsiders still can't read or write the chat", async () => {
    expect(await t.as(U.other, `select id from public.messages where conversation_id = '${conversation}'`)).toHaveLength(0);
    await expect(t.as(U.other, `select public.send_message('${conversation}', 'hi')`)).rejects.toThrow(/CONVERSATION_NOT_FOUND/);
    await expect(t.as(U.buyer, `update public.messages set body = 'changed' where conversation_id = '${conversation}'`)).rejects.toThrow();
    await expect(t.as(U.buyer, `delete from public.messages where conversation_id = '${conversation}'`)).rejects.toThrow();
  });
});
