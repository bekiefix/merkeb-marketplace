// STORE VIDEOS: YouTube/TikTok links tagged with the store's own listings.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

const add = (who: string, ref: string, ids: string[], platform = "youtube", title = "Unboxing Phone X") =>
  t.as<{ id: string }>(who, `select public.seller_add_video('${platform}', '${ref}', false, '${title}', 'Watch it', null, array[${ids.map((i) => `'${i}'`).join(",")}]::uuid[]) as id`);

describe("store videos", () => {
  let video: string;

  it("a seller adds a video tagged with their own listings only", async () => {
    await expect(add(U.seller, "dQw4w9WgXcQ", [LISTING.tea])).rejects.toThrow(/NOT_YOUR_LISTING/);
    await expect(add(U.seller, "dQw4w9WgXcQ", [])).rejects.toThrow(/TAG_1_TO_5/);
    await expect(add(U.seller, "bad id", [LISTING.phone])).rejects.toThrow(/INVALID_VIDEO/);
    await expect(add(U.seller, "12345678901234567890", [LISTING.phone], "tiktok", " ")).rejects.toThrow(/INVALID_VIDEO/);
    await expect(add(U.buyer, "dQw4w9WgXcQ", [LISTING.phone])).rejects.toThrow(/STORE_NOT_FOUND/);
    [{ id: video }] = await add(U.seller, "dQw4w9WgXcQ", [LISTING.ebook, LISTING.phone]);
    await expect(add(U.seller, "dQw4w9WgXcQ", [LISTING.phone])).rejects.toThrow(/ALREADY_ADDED/);
    const items = await t.as<{ listing_id: string }>(null, `select listing_id from public.store_video_items where video_id = '${video}' order by position`);
    expect(items.map((i) => i.listing_id)).toEqual([LISTING.ebook, LISTING.phone]);
  });

  it("Facebook and Snapchat videos are accepted too", async () => {
    await add(U.seller, "1234567890123", [LISTING.phone], "facebook", "Facebook reel");
    await add(U.seller, "W7_EDlXWTBiXAEEniNoMPwAAYc2t2ZWx6ZGh1AZM", [LISTING.phone], "snapchat", "Snap spotlight");
    await expect(add(U.seller, "not-a-number", [LISTING.phone], "facebook")).rejects.toThrow(/INVALID_VIDEO/);
    await expect(add(U.seller, "abc", [LISTING.phone], "vimeo")).rejects.toThrow(/INVALID_VIDEO/);
    await t.admin(`delete from public.store_videos where platform in ('facebook', 'snapchat')`);
  });

  it("everyone can watch; the feed lists tagged items; listing pages find their videos", async () => {
    await add(U.seller, "7234567890123456789", [LISTING.phone], "tiktok", "Phone X in 30 seconds");
    const feed = await t.as<{ id: string; listing_ids: string[]; store_slug_out: string }>(null, `select * from public.video_feed()`);
    expect(feed).toHaveLength(2);
    expect(feed.find((f) => f.id === video)?.listing_ids).toEqual([LISTING.ebook, LISTING.phone]);
    expect((await t.as(null, `select * from public.video_feed(10, 0, null, '${LISTING.ebook}')`)).length).toBe(1);
    expect((await t.as(null, `select * from public.video_feed(10, 0, 'tea-shop')`)).length).toBe(0);
  });

  it("views, buy clicks and likes count; only signed-in people like", async () => {
    await t.as(null, `select public.record_video_event('${video}', 'view')`);
    await t.as(null, `select public.record_video_event('${video}', 'buy')`);
    await expect(t.as(null, `select * from public.toggle_video_like('${video}')`)).rejects.toThrow();
    const [on] = await t.as<{ liked: boolean; like_count: string }>(U.buyer, `select * from public.toggle_video_like('${video}')`);
    expect([on.liked, Number(on.like_count)]).toEqual([true, 1]);
    const [off] = await t.as<{ liked: boolean; like_count: string }>(U.buyer, `select * from public.toggle_video_like('${video}')`);
    expect([off.liked, Number(off.like_count)]).toEqual([false, 0]);
    const [v] = await t.admin<{ views: string; buy_clicks: string }>(`select views, buy_clicks from public.store_videos where id = '${video}'`);
    expect([Number(v.views), Number(v.buy_clicks)]).toEqual([1, 1]);
    await expect(t.as(U.buyer, `update public.store_videos set views = 999`)).rejects.toThrow();
  });

  it("only the owner edits or deletes", async () => {
    await expect(t.as(U.other, `select public.seller_update_video('${video}', 'Hacked', null, array['${LISTING.phone}']::uuid[])`)).rejects.toThrow(/VIDEO_NOT_FOUND/);
    await t.as(U.seller, `select public.seller_update_video('${video}', 'Phone X review', null, array['${LISTING.phone}']::uuid[])`);
    const items = await t.as<{ listing_id: string }>(null, `select listing_id from public.store_video_items where video_id = '${video}'`);
    expect(items.map((i) => i.listing_id)).toEqual([LISTING.phone]);
  });

  it("reports go to moderators, who can remove the video", async () => {
    await expect(t.as(U.seller, `select public.report_video('${video}', 'spam')`)).rejects.toThrow(/OWN_VIDEO/);
    await t.as(U.buyer, `select public.report_video('${video}', 'scam', 'Fake phone')`);
    await expect(t.as(U.buyer, `select * from public.staff_video_reports()`)).rejects.toThrow(/NOT_ALLOWED/);
    const reports = await t.as<{ video_id: string; reports: string }>(U.moderator, `select * from public.staff_video_reports()`);
    expect(reports.map((r) => r.video_id)).toEqual([video]);
    await t.as(U.moderator, `select public.staff_decide_video('${video}', 'remove', 'Misleading product video')`);
    expect((await t.as(null, `select * from public.video_feed()`)).length).toBe(1);
    const n = await t.admin<{ kind: string }>(`select kind from public.notifications where user_id = '${U.seller}' and kind = 'video_removed'`);
    expect(n).toHaveLength(1);
  });
});
