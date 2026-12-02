// THE NAME — after migration 0021 the database says "Marzeneb", never "Merkeb".
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

describe("Marzeneb name in the database", () => {
  it("no database function still contains the old name", async () => {
    const rows = await t.admin<{ name: string }>(`
      select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and (p.prosrc ilike '%merkeb%' or p.prosrc like '%''MK-''%')`);
    expect(rows.map((r) => r.name)).toEqual([]);
  });

  it("new orders get MZ- numbers", async () => {
    const o = await t.placeOrder(U.buyer, [[LISTING.tea, 1]]);
    expect(o.order_number).toMatch(/^MZ-\d{6}-[A-Z0-9]+$/);
    await t.as(U.buyer, `select public.cancel_unpaid_order('${o.order_id}')`);
  });

  it("order history still records who did what (renamed internal settings work)", async () => {
    const o = await t.paidOrder(U.buyer, [[LISTING.phone, 1]]);
    const so = o.byStore(STORE.phones);
    await t.as(U.seller, `select public.seller_update_order_status('${so}', 'shipped', 'Bole Express 4471')`);
    await t.as(U.buyer, `select public.buyer_confirm_received('${so}')`);
    const events = await t.admin<{ status: string; actor: string; note: string | null }>(
      `select status::text, actor, note from public.seller_order_events where seller_order_id = '${so}' order by id`,
    );
    expect(events.find((e) => e.status === "shipped")).toMatchObject({ actor: "seller", note: "Bole Express 4471" });
    expect(events.find((e) => e.status === "completed")).toMatchObject({ actor: "buyer" });
  });

  it("messages written by the marketplace use the new name", async () => {
    const o = await t.paidOrder(U.buyer, [[LISTING.phone, 1]]);
    const so = o.byStore(STORE.phones);
    const [d] = await t.as<{ id: string }>(U.buyer, `select public.open_dispute('${so}', 'damaged', 'The screen was cracked on arrival', 50000) as id`);
    await t.as(U.seller, `select public.seller_answer_dispute('${d.id}', 0, 'It was fine when I shipped it')`);
    await t.as(U.buyer, `select public.buyer_escalate_dispute('${d.id}', 'Please check my photos')`);
    const notes = await t.admin<{ title: string; body: string }>(`select title, coalesce(body, '') body from public.notifications`);
    expect(notes.some((n) => n.title.includes("Marzeneb"))).toBe(true);
    expect(notes.filter((n) => /merkeb/i.test(n.title + n.body))).toEqual([]);
    const said = await t.admin<{ body: string }>(`select body from public.dispute_messages where dispute_id = '${d.id}' and author_role = 'system'`);
    expect(said.some((m) => m.body.includes("Marzeneb"))).toBe(true);
  });
});
