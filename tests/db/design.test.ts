// DESIGN: designer role, site design + undo, slides, banner ads, popular ranking.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, U, type TestDb } from "./harness";

let t: TestDb;
const DESIGNER = U.support; // the support person also becomes a designer in these tests

beforeAll(async () => {
  t = await createTestDatabase();
});

type Design = { theme: { brand: string }; menu: unknown[]; footer: unknown[]; home: { type: string }[]; announcement: Record<string, unknown>; logo_path: string | null };
const design = async () => (await t.as<Design>(null, `select * from public.site_design`))[0];
const save = (who: string, themeBrand: string, reason = "Brand refresh") =>
  t.as(who, `select public.designer_save_design(jsonb_set(theme, '{brand}', '"${themeBrand}"'), logo_path, announcement, menu, footer, home, '${reason}') from public.site_design`);

describe("designer role", () => {
  it("only admins give the role, and never 'admin'", async () => {
    await expect(t.as(U.moderator, `select public.admin_set_staff_role('${DESIGNER}', 'designer', true, 'Hire designer')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.admin, `select public.admin_set_staff_role('${DESIGNER}', 'admin', true, 'Promote please')`)).rejects.toThrow(/INVALID_ROLE/);
    await t.as(U.admin, `select public.admin_set_staff_role('${DESIGNER}', 'designer', true, 'Hire designer')`);
    const roles = await t.admin<{ role: string }>(`select role::text from public.user_roles where user_id = '${DESIGNER}'`);
    expect(roles.map((r) => r.role)).toContain("designer");
  });
});

describe("site design", () => {
  it("everyone can read it; it ships with a menu, footer and home rows", async () => {
    const d = await design();
    expect(d.theme.brand).toBe("#0f4c4a");
    expect(d.menu.length).toBeGreaterThan(3);
    expect(d.footer).toHaveLength(3);
    expect(d.home[0].type).toBe("slideshow");
  });

  it("designers save it; others can't; bad values are refused; every save can be undone", async () => {
    await expect(save(U.seller, "#123456")).rejects.toThrow(/NOT_ALLOWED/);
    await expect(save(U.moderator, "#123456")).rejects.toThrow(/NOT_ALLOWED/);
    await expect(save(DESIGNER, "red")).rejects.toThrow(/INVALID_DESIGN/);
    await save(DESIGNER, "#123456");
    await save(DESIGNER, "#abcdef", "Try purple");
    expect((await design()).theme.brand).toBe("#abcdef");
    const versions = await t.as<{ id: number; note: string }>(DESIGNER, `select id, note from public.site_design_versions order by id`);
    expect(versions.map((v) => v.note)).toEqual(["Brand refresh", "Try purple"]);
    await t.as(DESIGNER, `select public.designer_restore_design(${versions[1].id}, 'Undo purple')`);
    expect((await design()).theme.brand).toBe("#123456");
    expect(await t.as(U.seller, `select * from public.site_design_versions`)).toEqual([]);
  });
});

describe("slides", () => {
  it("designers add slides; visitors see only live ones", async () => {
    const [{ id }] = await t.as<{ id: string }>(DESIGNER, `select public.designer_save_slide(null, 'slides/a.webp', '/d/service', '{"en":"Services week"}', 1, true, null, null) as id`);
    await t.as(DESIGNER, `select public.designer_save_slide(null, 'slides/b.webp', '/', '{}', 2, true, now() + interval '1 day', null)`); // not started yet
    await expect(t.as(DESIGNER, `select public.designer_save_slide(null, '../x.webp', '/', '{}', 1, true, null, null)`)).rejects.toThrow(/INVALID_SLIDE/);
    await expect(t.as(DESIGNER, `select public.designer_save_slide(null, 'slides/c.webp', 'javascript:alert(1)', '{}', 1, true, null, null)`)).rejects.toThrow(/INVALID_SLIDE/);
    await expect(t.as(DESIGNER, `select public.designer_save_slide(null, 'slides/c.webp', '//evil.example', '{}', 1, true, null, null)`)).rejects.toThrow(/INVALID_SLIDE/);
    await expect(t.as(U.seller, `select public.designer_save_slide(null, 'slides/c.webp', '/', '{}', 1, true, null, null)`)).rejects.toThrow(/NOT_ALLOWED/);
    const live = await t.as<{ id: string }>(null, `select id from public.home_slides`);
    expect(live.map((s) => s.id)).toEqual([id]);
    expect((await t.as<{ p: string }>(DESIGNER, `select public.designer_delete_slide('${id}') as p`))[0].p).toBe("slides/a.webp");
  });
});

describe("banner ads", () => {
  let banner: string;
  it("a seller creates one pointing at their own store or listing", async () => {
    const [{ slug }] = await t.admin<{ slug: string }>(`select slug from public.stores where owner_id = '${U.seller}'`);
    const [{ ls }] = await t.admin<{ ls: string }>(`select slug as ls from public.listings where id = '${LISTING.phone}'`);
    await expect(t.as(U.seller, `select public.seller_create_banner('${U.seller}/banners/a.webp', '/store/someone-else', 3)`)).rejects.toThrow(/INVALID_LINK/);
    await expect(t.as(U.seller, `select public.seller_create_banner('${U.buyer}/banners/a.webp', '/store/${slug}', 3)`)).rejects.toThrow(/INVALID_PATH/);
    await expect(t.as(U.seller, `select public.seller_create_banner('${U.seller}/banners/a.webp', '/store/${slug}', 99)`)).rejects.toThrow(/INVALID_DAYS/);
    await expect(t.as(U.buyer, `select public.seller_create_banner('${U.buyer}/banners/a.webp', '/store/x', 3)`)).rejects.toThrow(/STORE_NOT_FOUND/);
    [{ id: banner }] = await t.as<{ id: string }>(U.seller, `select public.seller_create_banner('${U.seller}/banners/a.webp', '/store/${slug}/${ls}', 3) as id`);
    const [b] = await t.admin<{ price_minor: string; status: string }>(`select price_minor, status from public.banner_ads where id = '${banner}'`);
    expect([Number(b.price_minor), b.status]).toEqual([150000, "pending"]);
  });

  it("goes live only when paid AND approved, then shows in the slideshow", async () => {
    await expect(t.as(U.seller, `select public.seller_report_banner_payment('${banner}', 'telebirr', '')`)).rejects.toThrow(/REFERENCE_REQUIRED/);
    await t.as(U.seller, `select public.seller_report_banner_payment('${banner}', 'telebirr', 'TB998877')`);
    await expect(t.as(DESIGNER, `select public.admin_confirm_banner_payment('${banner}', 'Checked telebirr')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.admin, `select public.admin_confirm_banner_payment('${banner}', 'Checked telebirr')`);
    expect(await t.as(null, `select * from public.live_banners()`)).toEqual([]);
    await expect(t.as(U.seller, `select public.staff_review_banner('${banner}', true, 'Looks fine')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(DESIGNER, `select public.staff_review_banner('${banner}', true, 'Clear and honest')`);
    const live = await t.as<{ id: string; store_name: string }>(null, `select * from public.live_banners()`);
    expect(live.map((l) => l.id)).toEqual([banner]);
    const notes = await t.admin<{ kind: string }>(`select kind from public.notifications where user_id = '${U.seller}' and kind like 'banner_%' order by created_at`);
    expect(notes.map((n) => n.kind)).toEqual(["banner_paid", "banner_live"]);
  });

  it("rejected banners never show; unpaid ones can be cancelled", async () => {
    const [{ slug }] = await t.admin<{ slug: string }>(`select slug from public.stores where owner_id = '${U.seller}'`);
    const [{ id }] = await t.as<{ id: string }>(U.seller, `select public.seller_create_banner('${U.seller}/banners/b.webp', '/store/${slug}', 1) as id`);
    await t.as(U.moderator, `select public.staff_review_banner('${id}', false, 'Text too small to read')`);
    await expect(t.as(U.admin, `select public.admin_confirm_banner_payment('${id}', 'Paid after rejection')`)).rejects.toThrow(/NOT_NOW/);
    const [{ id: id2 }] = await t.as<{ id: string }>(U.seller, `select public.seller_create_banner('${U.seller}/banners/c.webp', '/store/${slug}', 1) as id`);
    expect((await t.as<{ p: string }>(U.seller, `select public.seller_cancel_banner('${id2}') as p`))[0].p).toBe(`${U.seller}/banners/c.webp`);
    expect((await t.as(null, `select * from public.live_banners()`)).length).toBe(1);
  });
});

describe("popular", () => {
  it("ranks by recent sales and views", async () => {
    await t.paidOrder(U.buyer, [[LISTING.phone, 2]]);
    const ids = await t.as<{ id: string }>(null, `select public.popular_listing_ids(null, null, 5) as id`);
    expect(ids[0].id).toBe(LISTING.phone);
  });
});

describe("watch layout", () => {
  const layout = (order: string[], actions = "bottom") =>
    JSON.stringify({ order, hidden: ["caption"], actions, buyColor: "red", buyLabel: { en: "Shop" }, itemSize: "cards", overlay: "dark" });
  it("designers save it; bad values are refused; undo brings the old one back", async () => {
    const before = (await t.as<{ watch: { order: string[] } }>(null, `select watch from public.site_design`))[0].watch;
    expect(before.order[0]).toBe("buy");
    await expect(t.as(U.seller, `select public.designer_save_watch('${layout(["social", "buy"])}', 'Try social first')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(DESIGNER, `select public.designer_save_watch('${layout(["evil"])}', 'Bad part')`)).rejects.toThrow(/INVALID_DESIGN/);
    await expect(t.as(DESIGNER, `select public.designer_save_watch('${layout(["buy"], "top")}', 'Bad side')`)).rejects.toThrow(/INVALID_DESIGN/);
    await t.as(DESIGNER, `select public.designer_save_watch('${layout(["social", "buy", "title"])}', 'Social icons first')`);
    expect((await t.as<{ watch: { order: string[] } }>(null, `select watch from public.site_design`))[0].watch.order).toEqual(["social", "buy", "title"]);
    const [{ id }] = await t.as<{ id: number }>(DESIGNER, `select id from public.site_design_versions where note = 'Social icons first'`);
    await t.as(DESIGNER, `select public.designer_restore_design(${id}, 'Undo')`);
    expect((await t.as<{ watch: { order: string[] } }>(null, `select watch from public.site_design`))[0].watch.order[0]).toBe("buy");
  });
});

describe("facebook login switch", () => {
  it("designers turn the button on and off; others can't", async () => {
    expect((await t.as<{ facebook_login: boolean }>(null, `select facebook_login from public.site_design`))[0].facebook_login).toBe(true);
    await expect(t.as(U.seller, `select public.designer_set_facebook_login(false, 'Turn it off')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(DESIGNER, `select public.designer_set_facebook_login(false, 'Facebook app not ready yet')`);
    expect((await t.as<{ facebook_login: boolean }>(null, `select facebook_login from public.site_design`))[0].facebook_login).toBe(false);
  });
});
