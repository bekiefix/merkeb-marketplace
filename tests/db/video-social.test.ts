// VIDEO COMMENTS, SHARES, STORE FOLLOWERS
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
let video: string;
beforeAll(async () => {
  t = await createTestDatabase();
});

describe("followers", () => {
  it("people follow and unfollow; not their own store; counts stay right", async () => {
    await expect(t.as(null, `select * from public.toggle_store_follow('${STORE.phones}')`)).rejects.toThrow();
    await expect(t.as(U.seller, `select * from public.toggle_store_follow('${STORE.phones}')`)).rejects.toThrow(/OWN_STORE/);
    const [a] = await t.as<{ following: boolean; follower_count: string }>(U.buyer, `select * from public.toggle_store_follow('${STORE.phones}')`);
    expect([a.following, Number(a.follower_count)]).toEqual([true, 1]);
    await t.as(U.other, `select * from public.toggle_store_follow('${STORE.phones}')`);
    const [b] = await t.as<{ following: boolean; follower_count: string }>(U.other, `select * from public.toggle_store_follow('${STORE.phones}')`);
    expect([b.following, Number(b.follower_count)]).toEqual([false, 1]);
    await expect(t.as(U.seller, `update public.stores set followers = 9999 where id = '${STORE.phones}'`)).rejects.toThrow();
  });

  it("followers hear about new videos and newly published listings (once)", async () => {
    [{ id: video }] = await t.as<{ id: string }>(U.seller, `select public.seller_add_video('youtube', 'dQw4w9WgXcQ', false, 'Phone X review', null, null, array['${LISTING.phone}']::uuid[]) as id`);
    await t.admin(`insert into public.listings (store_id, department, category_id, title, slug, price_minor, status, stock_quantity, condition)
                   select '${STORE.phones}', 'physical', category_id, 'New case', 'new-guide-zz99', 5000, 'draft', 3, 'new' from public.listings where id = '${LISTING.phone}'`);
    await t.admin(`update public.listings set status = 'active' where slug = 'new-guide-zz99'`);
    await t.admin(`update public.listings set status = 'paused' where slug = 'new-guide-zz99'`);
    await t.admin(`update public.listings set status = 'active' where slug = 'new-guide-zz99'`);
    const n = await t.admin<{ kind: string }>(`select kind from public.notifications where user_id = '${U.buyer}' and kind like 'store_new_%' order by created_at`);
    expect(n.map((x) => x.kind)).toEqual(["store_new_video", "store_new_listing"]);
  });

  it("the feed shows followers and whether I follow", async () => {
    const [mine] = await t.as<{ following: boolean; store_followers: string }>(U.buyer, `select following, store_followers from public.video_feed()`);
    expect([mine.following, Number(mine.store_followers)]).toEqual([true, 1]);
    const [anon] = await t.as<{ following: boolean }>(null, `select following from public.video_feed()`);
    expect(anon.following).toBe(false);
  });
});

describe("comments", () => {
  let top: string;
  let reply: string;
  it("signed-in people comment and reply (one level); the owner is told", async () => {
    await expect(t.as(null, `select public.add_video_comment('${video}', 'Hi')`)).rejects.toThrow();
    await expect(t.as(U.buyer, `select public.add_video_comment('${video}', '   ')`)).rejects.toThrow(/INVALID_COMMENT/);
    [{ id: top }] = await t.as<{ id: string }>(U.buyer, `select public.add_video_comment('${video}', 'Is it original?') as id`);
    [{ id: reply }] = await t.as<{ id: string }>(U.seller, `select public.add_video_comment('${video}', 'Yes, with warranty', '${top}') as id`);
    const [{ id: deep }] = await t.as<{ id: string }>(U.other, `select public.add_video_comment('${video}', 'Thanks!', '${reply}') as id`);
    const [d] = await t.admin<{ parent_id: string }>(`select parent_id from public.video_comments where id = '${deep}'`);
    expect(d.parent_id).toBe(top);
    const tops = await t.as<{ id: string; replies: string }>(null, `select * from public.video_comment_list('${video}')`);
    expect(tops.map((c) => [c.id, Number(c.replies)])).toEqual([[top, 2]]);
    const replies = await t.as<{ is_store_owner: boolean }>(null, `select * from public.video_comment_list('${video}', '${top}')`);
    expect(replies.map((r) => r.is_store_owner)).toEqual([true, false]);
    const kinds = await t.admin<{ user_id: string; kind: string }>(`select user_id, kind from public.notifications where kind in ('video_comment', 'comment_reply') order by created_at`);
    expect(kinds).toEqual([
      { user_id: U.seller, kind: "video_comment" },
      { user_id: U.buyer, kind: "comment_reply" },
      { user_id: U.buyer, kind: "comment_reply" },
      { user_id: U.seller, kind: "video_comment" },
    ]);
    const [v] = await t.admin<{ comments: string }>(`select comments from public.store_videos where id = '${video}'`);
    expect(Number(v.comments)).toBe(3);
  });

  it("likes, pins (owner only) and deletes (author, owner or moderator)", async () => {
    const [l] = await t.as<{ liked: boolean; like_count: string }>(U.other, `select * from public.toggle_comment_like('${top}')`);
    expect([l.liked, Number(l.like_count)]).toEqual([true, 1]);
    await expect(t.as(U.buyer, `select public.pin_video_comment('${top}', true)`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.seller, `select public.pin_video_comment('${top}', true)`);
    expect((await t.as<{ pinned: boolean }>(null, `select pinned from public.video_comment_list('${video}')`))[0].pinned).toBe(true);
    await expect(t.as(U.other, `select public.delete_video_comment('${reply}')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.seller, `select public.delete_video_comment('${top}')`); // owner removes a buyer's comment (and its replies)
    expect(await t.as(null, `select * from public.video_comment_list('${video}')`)).toEqual([]);
    const [v] = await t.admin<{ comments: string }>(`select comments from public.store_videos where id = '${video}'`);
    expect(Number(v.comments)).toBe(0);
  });

  it("shares are counted", async () => {
    await t.as(null, `select public.record_video_event('${video}', 'share')`);
    const [v] = await t.as<{ shares: string }>(null, `select shares from public.video_feed()`);
    expect(Number(v.shares)).toBe(1);
  });
});
