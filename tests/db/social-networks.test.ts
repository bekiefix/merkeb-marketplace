// SOCIAL NETWORKS managed by the Designer: edit, add, hide, order, Marzeneb's own accounts
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

const R = "Designer updates icons";
const save = (who: string, net: Record<string, unknown>) =>
  t.as<{ old: string | null }>(who, `select public.designer_save_network('${JSON.stringify(net).replace(/'/g, "''")}'::jsonb, '${R}') as old`);
const publicLinks = async () =>
  (await t.as<{ network: string; handle: string }>(null, `select network, handle from public.store_social_links order by network`)).map((r) => r.network);

describe("social networks", () => {
  it("starts with the 9 built-ins, readable by anyone", async () => {
    const rows = await t.as<{ id: string }>(null, `select id from public.social_networks where enabled order by sort`);
    expect(rows.map((r) => r.id)).toEqual(["tiktok", "instagram", "facebook", "telegram", "youtube", "whatsapp", "x", "linkedin", "website"]);
  });

  it("only designers (and admins) edit", async () => {
    await expect(save(U.seller, { id: "tiktok", name: "TikTok" })).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.admin, `select public.admin_set_staff_role('${U.support}', 'designer', true, 'Hire designer')`);
    await save(U.support, { id: "tiktok", name: "TikTok Shop", icon_path: "social/aaaaaaaa-1111.svg", bg_color: "#000000" });
    const [row] = await t.as<{ name: string; icon_path: string }>(null, `select name, icon_path from public.social_networks where id = 'tiktok'`);
    expect(row).toEqual({ name: "TikTok Shop", icon_path: "social/aaaaaaaa-1111.svg" });
    // replacing the icon returns the old file so the app can delete it
    expect((await save(U.support, { id: "tiktok", name: "TikTok", icon_path: "social/bbbbbbbb-2222.png", bg_color: "#000000" }))[0].old).toBe("social/aaaaaaaa-1111.svg");
    await expect(save(U.support, { id: "tiktok", name: "TikTok", icon_path: "../evil.svg" })).rejects.toThrow(/INVALID_NETWORK/);
  });

  it("adds a new network with a safe https link pattern", async () => {
    await expect(save(U.support, { id: "threads", name: "Threads", link_template: "javascript:alert({handle})" })).rejects.toThrow(/INVALID_NETWORK/);
    await expect(save(U.support, { id: "threads", name: "Threads", link_template: "https://www.threads.net/@" })).rejects.toThrow(/INVALID_NETWORK/);
    await save(U.support, { id: "threads", name: "Threads", link_template: "https://www.threads.net/@{handle}", prefix: "@", placeholder: "abebe" });
    // sellers can use it now
    await t.as(U.seller, `select public.seller_set_social_links('{"threads": "abebe.shop", "tiktok": "abebe.phones"}'::jsonb)`);
    expect(await publicLinks()).toEqual(["threads", "tiktok"]);
    await expect(t.as(U.seller, `select public.seller_set_social_links('{"threads": "bad handle!"}'::jsonb)`)).rejects.toThrow(/INVALID_THREADS/);
    await expect(t.as(U.seller, `select public.seller_set_social_links('{"myspace": "abebe"}'::jsonb)`)).rejects.toThrow(/INVALID_MYSPACE/);
  });

  it("hiding keeps sellers' usernames; restoring shows them again", async () => {
    await t.as(U.support, `select public.designer_hide_network('threads', true, '${R}')`);
    expect(await publicLinks()).toEqual(["tiktok"]);
    // the seller saves again without threads: their threads username is kept
    await t.as(U.seller, `select public.seller_set_social_links('{"tiktok": "abebe.phones"}'::jsonb)`);
    await expect(t.as(U.seller, `select public.seller_set_social_links('{"threads": "abebe.shop"}'::jsonb)`)).rejects.toThrow(/INVALID_THREADS/);
    await t.as(U.support, `select public.designer_hide_network('threads', false, '${R}')`);
    expect(await publicLinks()).toEqual(["threads", "tiktok"]);
  });

  it("reorders", async () => {
    await t.as(U.support, `select public.designer_order_networks(array['telegram', 'threads', 'tiktok'])`);
    const rows = await t.as<{ id: string }>(null, `select id from public.social_networks order by sort limit 3`);
    expect(rows.map((r) => r.id)).toEqual(["telegram", "threads", "tiktok"]);
    await expect(t.as(U.seller, `select public.designer_order_networks(array['x'])`)).rejects.toThrow(/NOT_ALLOWED/);
  });

  it("Marzeneb's own accounts for the footer", async () => {
    await t.as(U.support, `select public.designer_set_site_social('{"telegram": "marzeneb", "threads": "marzeneb"}'::jsonb, '${R}')`);
    const rows = await t.as<{ network: string }>(null, `select network from public.site_social_links order by network`);
    expect(rows.map((r) => r.network)).toEqual(["telegram", "threads"]);
    await expect(t.as(U.support, `select public.designer_set_site_social('{"telegram": "x"}'::jsonb, '${R}')`)).rejects.toThrow(/INVALID_TELEGRAM/);
    await expect(t.as(U.seller, `select public.designer_set_site_social('{}'::jsonb, '${R}')`)).rejects.toThrow(/NOT_ALLOWED/);
  });
});
