// STORE SOCIAL LINKS: only usernames are stored; Marzeneb builds the links.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});
const set = (who: string, links: Record<string, string>) =>
  t.as(who, `select public.seller_set_social_links('${JSON.stringify(links)}'::jsonb)`);

describe("store social links", () => {
  it("owners save good usernames; bad ones are refused by name", async () => {
    await set(U.seller, { tiktok: "abebe.phones", instagram: "abebe_phones", telegram: "abebephones", whatsapp: "251911223344",
      facebook: "abebephones", youtube: "@abebephones", x: "abebe_ph", linkedin: "company/abebe-phones", website: "https://abebe.et/shop" });
    const rows = await t.as<{ network: string }>(null, `select network from public.store_social_links where store_id = '${STORE.phones}' order by network`);
    expect(rows).toHaveLength(9);
    await expect(set(U.seller, { website: "javascript:alert(1)" })).rejects.toThrow(/INVALID_WEBSITE/);
    await expect(set(U.seller, { whatsapp: "+251 911" })).rejects.toThrow(/INVALID_WHATSAPP/);
    await expect(set(U.seller, { tiktok: "https://evil.example" })).rejects.toThrow(/INVALID_TIKTOK/);
    await expect(set(U.seller, { myspace: "x" })).rejects.toThrow(/INVALID_MYSPACE/);
    // a failed save changes nothing
    expect((await t.as(null, `select * from public.store_social_links where store_id = '${STORE.phones}'`)).length).toBe(9);
  });

  it("empty values remove a link; people without a store can't save", async () => {
    await set(U.seller, { tiktok: "abebe.phones", instagram: "" });
    expect((await t.as<{ network: string }>(null, `select network from public.store_social_links where store_id = '${STORE.phones}'`)).map((r) => r.network)).toEqual(["tiktok"]);
    await expect(set(U.buyer, { tiktok: "someone" })).rejects.toThrow(/STORE_NOT_FOUND/);
    await expect(t.as(U.buyer, `insert into public.store_social_links (store_id, network, handle) values ('${STORE.phones}', 'x', 'hacker')`)).rejects.toThrow();
  });

  it("moderators remove links and the owner is told", async () => {
    await expect(t.as(U.seller, `select public.staff_clear_social_links('${STORE.phones}', 'Scam links')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.moderator, `select public.staff_clear_social_links('${STORE.phones}', 'Telegram account sells fake phones')`);
    expect((await t.as(null, `select * from public.store_social_links where store_id = '${STORE.phones}'`)).length).toBe(0);
    expect((await t.admin(`select 1 from public.notifications where user_id = '${U.seller}' and kind = 'social_links_removed'`)).length).toBe(1);
  });
});
