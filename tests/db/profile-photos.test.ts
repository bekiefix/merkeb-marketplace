// PROFILE PHOTOS: public profiles, store logo/cover, reports and removal.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

describe("public profiles", () => {
  it("exist for every user, follow the display name, and show only public things", async () => {
    const [p] = await t.as<Record<string, unknown>>(null, `select * from public.public_profiles where user_id = '${U.buyer}'`);
    expect(Object.keys(p).sort()).toEqual(["avatar_path", "bio", "cover_path", "created_at", "display_name", "updated_at", "user_id"]);
    await t.admin(`update public.profiles set display_name = 'Sara Tesfaye' where id = '${U.buyer}'`);
    const [p2] = await t.as<{ display_name: string }>(null, `select display_name from public.public_profiles where user_id = '${U.buyer}'`);
    expect(p2.display_name).toBe("Sara Tesfaye");
    await expect(t.as(U.buyer, `update public.public_profiles set bio = 'x'`)).rejects.toThrow();
  });

  it("photos must be in your own folder; replaced files are returned for deleting", async () => {
    await expect(t.as(U.buyer, `select public.update_public_profile('Hi', '${U.seller}/avatar/a.webp', null)`)).rejects.toThrow(/INVALID_PATH/);
    await expect(t.as(U.buyer, `select public.update_public_profile('Hi', '${U.buyer}/cover/a.webp', null)`)).rejects.toThrow(/INVALID_PATH/); // wrong sub-folder
    expect(await t.as(U.buyer, `select public.update_public_profile('I love coffee', '${U.buyer}/avatar/1.webp', '${U.buyer}/cover/1.webp') as f`)).toEqual([]);
    const old = await t.as<{ f: string }>(U.buyer, `select public.update_public_profile('I love coffee', '${U.buyer}/avatar/2.webp', '${U.buyer}/cover/1.webp') as f`);
    expect(old.map((r) => r.f)).toEqual([`${U.buyer}/avatar/1.webp`]);
    const [p] = await t.as<{ bio: string; avatar_path: string }>(null, `select bio, avatar_path from public.public_profiles where user_id = '${U.buyer}'`);
    expect(p).toEqual({ bio: "I love coffee", avatar_path: `${U.buyer}/avatar/2.webp` });
  });
});

describe("store pictures", () => {
  it("only the owner, only their folder", async () => {
    await t.as(U.seller, `select public.update_store_images('${U.seller}/store/logo.webp', '${U.seller}/store/cover.webp')`);
    await expect(t.as(U.seller, `select public.update_store_images('${U.buyer}/store/x.webp', null)`)).rejects.toThrow(/INVALID_PATH/);
    await expect(t.as(U.buyer, `select public.update_store_images(null, null)`)).rejects.toThrow(/STORE_NOT_FOUND/);
    const [s] = await t.as<{ logo_path: string }>(null, `select logo_path from public.stores where id = '${STORE.phones}'`);
    expect(s.logo_path).toBe(`${U.seller}/store/logo.webp`);
  });
});

describe("reports", () => {
  it("anyone can report a photo; moderators remove it and the owner is told", async () => {
    await expect(t.as(U.seller, `select public.report_photo('store_logo', '${STORE.phones}', 'abuse')`)).rejects.toThrow(/OWN_PHOTO/);
    await t.as(U.buyer, `select public.report_photo('store_logo', '${STORE.phones}', 'abuse', 'Offensive picture')`);
    await t.as(U.other, `select public.report_photo('store_logo', '${STORE.phones}', 'spam')`);
    await t.as(U.other, `select public.report_photo('store_logo', '${STORE.phones}', 'spam')`); // twice counts once
    await expect(t.as(U.buyer, `select * from public.staff_photo_reports()`)).rejects.toThrow(/NOT_ALLOWED/);
    const list = await t.as<{ photo: string; reports: string; reasons: string[] }>(U.moderator, `select * from public.staff_photo_reports()`);
    expect(list).toHaveLength(1);
    expect(Number(list[0].reports)).toBe(2);
    expect(list[0].reasons.sort()).toEqual(["abuse", "spam"]);

    const [{ f }] = await t.as<{ f: string }>(U.moderator, `select public.staff_decide_photo('store_logo', '${STORE.phones}', 'remove', 'Offensive image') as f`);
    expect(f).toBe(`${U.seller}/store/logo.webp`);
    const [s] = await t.admin<{ logo_path: string | null; cover_path: string }>(`select logo_path, cover_path from public.stores where id = '${STORE.phones}'`);
    expect(s).toEqual({ logo_path: null, cover_path: `${U.seller}/store/cover.webp` }); // only the logo
    const notes = await t.admin(`select 1 from public.notifications where user_id = '${U.seller}' and kind = 'photo_removed'`);
    expect(notes).toHaveLength(1);
    expect(await t.as(U.moderator, `select * from public.staff_photo_reports()`)).toEqual([]);
  });

  it("dismissing keeps the photo", async () => {
    await t.as(U.seller, `select public.report_photo('avatar', '${U.buyer}', 'other')`);
    await t.as(U.moderator, `select public.staff_decide_photo('avatar', '${U.buyer}', 'dismiss', 'It is fine')`);
    const [p] = await t.admin<{ avatar_path: string }>(`select avatar_path from public.public_profiles where user_id = '${U.buyer}'`);
    expect(p.avatar_path).toBe(`${U.buyer}/avatar/2.webp`);
  });
});
