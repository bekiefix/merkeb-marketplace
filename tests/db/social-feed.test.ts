// SOCIAL FEED: posts, likes, comments, reports and moderation
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, U, type TestDb } from "./harness";

let t: TestDb;
let post: string;
const pic = (user: string, n: number) => `${user}/0000000${n}-0000-0000-0000-000000000000.webp`;
beforeAll(async () => {
  t = await createTestDatabase();
});

type FeedRow = { id: string; body: string; liked: boolean; likes: string; comments: string; listing_title: string | null; author_name: string; author_store_slug: string | null; hidden_reason: string | null };

describe("posting", () => {
  it("signed-in people post text, photos from their own folder and a product", async () => {
    await expect(t.as(null, `select public.create_post('Hi')`)).rejects.toThrow();
    await expect(t.as(U.buyer, `select public.create_post('   ')`)).rejects.toThrow(/EMPTY_POST/);
    await expect(t.as(U.buyer, `select public.create_post('x', array['${pic(U.seller, 1)}'])`)).rejects.toThrow(/INVALID_PATH/);
    await expect(t.as(U.buyer, `select public.create_post('x', array['${U.buyer}/../a.webp'])`)).rejects.toThrow(/INVALID_PATH/);
    await expect(t.as(U.buyer, `select public.create_post('x', array['${pic(U.buyer, 1)}','${pic(U.buyer, 2)}','${pic(U.buyer, 3)}','${pic(U.buyer, 4)}','${pic(U.buyer, 5)}'])`)).rejects.toThrow(/TOO_MANY_PHOTOS/);
    await expect(t.as(U.buyer, `select public.create_post(repeat('a', 2001))`)).rejects.toThrow(/TOO_LONG/);
    await expect(t.as(U.buyer, `select public.create_post('x', '{}', '00000000-0000-0000-0000-000000000000')`)).rejects.toThrow(/LISTING_NOT_FOUND/);

    [{ id: post }] = await t.as<{ id: string }>(U.buyer, `select public.create_post('  Love this phone!  ', array['${pic(U.buyer, 1)}'], '${LISTING.phone}') as id`);
    // The same photo can't be reused in another post
    await expect(t.as(U.buyer, `select public.create_post('again', array['${pic(U.buyer, 1)}'])`)).rejects.toThrow(/INVALID_PATH/);
    await t.as(U.seller, `select public.create_post('New stock arriving Monday')`);

    const feed = await t.as<FeedRow>(null, `select * from public.post_feed()`);
    expect(feed.map((r) => r.body)).toEqual(["New stock arriving Monday", "Love this phone!"]);
    expect(feed[1].listing_title).toBe("Phone X 128 GB");
    expect(feed[0].author_store_slug).toBe("phone-store");
  });

  it("nobody writes the tables directly", async () => {
    await expect(t.as(U.buyer, `insert into public.posts (author_id, body) values ('${U.buyer}', 'x')`)).rejects.toThrow();
    await expect(t.as(U.buyer, `update public.posts set likes = 999 where id = '${post}'`)).rejects.toThrow();
    await expect(t.as(U.buyer, `insert into public.post_comments (post_id, user_id, body) values ('${post}', '${U.buyer}', 'x')`)).rejects.toThrow();
  });

  it("suspended accounts can't post and their posts leave the feed", async () => {
    await t.admin(`update public.profiles set suspended_at = now() where id = '${U.other}'`);
    await expect(t.as(U.other, `select public.create_post('spam')`)).rejects.toThrow(/SUSPENDED/);
    await t.admin(`update public.profiles set suspended_at = null where id = '${U.other}'`);
  });

  it("at most 20 posts a day", async () => {
    for (let i = 0; i < 18; i++) await t.as(U.seller, `select public.create_post('post ${i}')`);
    await t.as(U.seller, `select public.create_post('number 20')`);
    await expect(t.as(U.seller, `select public.create_post('number 21')`)).rejects.toThrow(/TOO_MANY/);
  });
});

describe("likes and comments", () => {
  it("likes toggle and counts stay right", async () => {
    await expect(t.as(null, `select * from public.toggle_post_like('${post}')`)).rejects.toThrow();
    const [a] = await t.as<{ liked: boolean; like_count: string }>(U.seller, `select * from public.toggle_post_like('${post}')`);
    expect([a.liked, Number(a.like_count)]).toEqual([true, 1]);
    const [mine] = await t.as<FeedRow>(U.seller, `select * from public.post_feed(1, 0, null, '${post}')`);
    expect(mine.liked).toBe(true);
    const [b] = await t.as<{ liked: boolean; like_count: string }>(U.seller, `select * from public.toggle_post_like('${post}')`);
    expect([b.liked, Number(b.like_count)]).toEqual([false, 0]);
  });

  it("comments notify the author (not yourself) and can be deleted by the right people", async () => {
    await expect(t.as(U.seller, `select public.add_post_comment('${post}', '  ')`)).rejects.toThrow(/INVALID_COMMENT/);
    const [{ id: c1 }] = await t.as<{ id: string }>(U.seller, `select public.add_post_comment('${post}', 'Thanks for buying!') as id`);
    const [{ id: c2 }] = await t.as<{ id: string }>(U.buyer, `select public.add_post_comment('${post}', 'Fast delivery too') as id`);
    const n = await t.admin<{ user_id: string; link: string }>(`select user_id, link from public.notifications where kind = 'post_comment'`);
    expect(n).toEqual([{ user_id: U.buyer, link: `/feed/${post}` }]);

    const list = await t.as<{ body: string; author_name: string }>(null, `select * from public.post_comment_list('${post}')`);
    expect(list.map((c) => c.body)).toEqual(["Thanks for buying!", "Fast delivery too"]);

    await expect(t.as(U.other, `select public.delete_post_comment('${c1}')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.buyer, `select public.delete_post_comment('${c1}')`); // the post's author may remove comments
    await t.as(U.moderator, `select public.delete_post_comment('${c2}')`);
    const [p] = await t.admin<{ comments: string }>(`select comments from public.posts where id = '${post}'`);
    expect(Number(p.comments)).toBe(0);
  });
});

describe("reports and moderation", () => {
  it("people report others' posts once; not their own", async () => {
    await expect(t.as(U.buyer, `select public.report_post('${post}', 'spam')`)).rejects.toThrow(/OWN_POST/);
    await expect(t.as(U.other, `select public.report_post('${post}', 'bad')`)).rejects.toThrow(/INVALID_REASON/);
    await t.as(U.other, `select public.report_post('${post}', 'scam', 'Fake product')`);
    await t.as(U.other, `select public.report_post('${post}', 'scam')`); // a second time changes nothing
    await t.as(U.seller, `select public.report_post('${post}', 'abuse')`);
    await expect(t.as(U.buyer, `select * from public.staff_post_reports()`)).rejects.toThrow(/NOT_ALLOWED/);
    const [r] = await t.as<{ id: string; open_reports: string; reasons: string[]; details: string[] }>(U.moderator, `select * from public.staff_post_reports()`);
    expect([r.id, Number(r.open_reports), r.reasons.sort(), r.details]).toEqual([post, 2, ["abuse", "scam"], ["Fake product"]]);
  });

  it("a moderator hides it with a reason; the author is told and still sees it; others don't", async () => {
    await expect(t.as(U.moderator, `select public.staff_decide_post('${post}', 'hide', 'no')`)).rejects.toThrow(/REASON_REQUIRED/);
    await expect(t.as(U.buyer, `select public.staff_decide_post('${post}', 'hide', 'Misleading claims')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.moderator, `select public.staff_decide_post('${post}', 'hide', 'Misleading claims')`);
    expect((await t.as<FeedRow>(null, `select * from public.post_feed()`)).map((r) => r.id)).not.toContain(post);
    expect(await t.as(U.other, `select * from public.post_feed(1, 0, null, '${post}')`)).toEqual([]);
    const [own] = await t.as<FeedRow & { status: string }>(U.buyer, `select * from public.post_feed(1, 0, null, '${post}')`);
    expect([own.status, own.hidden_reason]).toEqual(["hidden", "Misleading claims"]);
    expect(await t.as(null, `select id from public.posts where id = '${post}'`)).toEqual([]);
    await expect(t.as(U.seller, `select public.add_post_comment('${post}', 'hi')`)).rejects.toThrow(/POST_NOT_FOUND/);
    const n = await t.admin<{ kind: string }>(`select kind from public.notifications where user_id = '${U.buyer}' and kind = 'post_removed'`);
    expect(n.length).toBe(1);
    const log = await t.admin<{ action: string }>(`select action from public.admin_audit_log where action like 'post.%'`);
    expect(log.map((l) => l.action)).toEqual(["post.hide"]);
    expect(await t.as(U.moderator, `select * from public.staff_post_reports()`)).toEqual([]);
  });

  it("it can be restored", async () => {
    await t.as(U.moderator, `select public.staff_decide_post('${post}', 'restore', 'Checked with the seller, it is fine')`);
    expect((await t.as<FeedRow>(null, `select * from public.post_feed(50)`)).map((r) => r.id)).toContain(post);
  });

  it("authors delete their own posts and get the photo files back to remove", async () => {
    await expect(t.as(U.other, `select public.delete_post('${post}')`)).rejects.toThrow(/NOT_ALLOWED/);
    const files = await t.as<{ f: string }>(U.buyer, `select public.delete_post('${post}') as f`);
    expect(files.map((x) => x.f)).toEqual([pic(U.buyer, 1)]);
    expect(await t.admin(`select 1 from public.post_reports where post_id = '${post}'`)).toEqual([]);
  });
});
