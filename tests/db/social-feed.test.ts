// SOCIAL FEED (migration 0048): posts, likes, saves, comments, follows, blocks, reports
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

type FeedRow = {
  id: string;
  author_id: string;
  store_id: string | null;
  store_name: string | null;
  caption: string;
  image_paths: string[];
  listing_ids: string[];
  like_count: string;
  comment_count: string;
  share_count: string;
  liked: boolean;
  saved: boolean;
  following_author: boolean;
  score: number;
};

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const arr = (xs: string[], type = "text") => `array[${xs.map(q).join(",")}]::${type}[]`;

async function post(
  who: string,
  caption: string,
  opts: { images?: string[]; listings?: string[]; asStore?: boolean; video?: [string, string] } = {},
) {
  const [r] = await t.as<{ id: string }>(
    who,
    `select public.create_post(${q(caption)}, ${arr(opts.images ?? [])}, ${arr(opts.listings ?? [], "uuid")}, ${opts.asStore ? "true" : "false"},
       ${opts.video ? q(opts.video[0]) : "null"}, ${opts.video ? q(opts.video[1]) : "null"}, false) as id`,
  );
  return r.id;
}
const feed = (who: string | null, mode = "for_you", target: string | null = null, extra = "") =>
  t.as<FeedRow>(who, `select * from public.feed_posts(${q(mode)}, ${target ? q(target) : "null"}${extra})`);
const notes = (user: string, kind: string) =>
  t.admin<{ title: string }>(`select title from public.notifications where user_id = '${user}' and kind = '${kind}' order by created_at`);

describe("creating posts", () => {
  it("people post text, photos from their own folder, tagged products and video links", async () => {
    const id = await post(U.buyer, "My new phone!", {
      images: [`${U.buyer}/posts/a.webp`, `${U.buyer}/posts/b.jpg`],
      listings: [LISTING.phone, LISTING.tea],
    });
    const [row] = await feed(U.buyer, "one", id);
    expect(row.caption).toBe("My new phone!");
    expect(row.image_paths).toEqual([`${U.buyer}/posts/a.webp`, `${U.buyer}/posts/b.jpg`]);
    expect(row.listing_ids).toEqual([LISTING.phone, LISTING.tea]);
    expect(row.store_id).toBeNull();

    const v = await post(U.other, "", { video: ["youtube", "dQw4w9WgXcQ"] });
    expect((await feed(null, "one", v))[0].id).toBe(v);
  });

  it("a seller posts as their store; people without a store can't", async () => {
    const id = await post(U.seller, "New stock arrived", { asStore: true, listings: [LISTING.phone] });
    const [row] = await feed(null, "one", id);
    expect([row.store_id, row.store_name]).toEqual([STORE.phones, "Phone Store"]);
    await expect(post(U.buyer, "pretend store", { asStore: true })).rejects.toThrow(/STORE_NOT_FOUND/);
  });

  it("refuses bad posts", async () => {
    await expect(t.as(null, `select public.create_post('hi')`)).rejects.toThrow();
    await expect(post(U.buyer, "   ")).rejects.toThrow(/EMPTY_POST/);
    await expect(post(U.buyer, "x".repeat(2201))).rejects.toThrow(/CAPTION_TOO_LONG/);
    await expect(post(U.buyer, "steal", { images: [`${U.seller}/posts/a.webp`] })).rejects.toThrow(/INVALID_PATH/);
    await expect(post(U.buyer, "escape", { images: [`${U.buyer}/posts/../../x.webp`] })).rejects.toThrow(/INVALID_PATH/);
    await expect(post(U.buyer, "dupe", { images: [`${U.buyer}/posts/a.webp`, `${U.buyer}/posts/a.webp`] })).rejects.toThrow(/INVALID_PATH/);
    const eleven = Array.from({ length: 11 }, (_, i) => `${U.buyer}/posts/${i}.webp`);
    await expect(post(U.buyer, "many", { images: eleven })).rejects.toThrow(/TOO_MANY_IMAGES/);
    await expect(post(U.buyer, "bad video", { video: ["youtube", "not-an-id"] })).rejects.toThrow(/INVALID_VIDEO/);
    await expect(post(U.buyer, "bad video", { video: ["vimeo", "12345678"] })).rejects.toThrow(/INVALID_VIDEO/);
    await expect(post(U.buyer, "gone", { listings: ["b0000000-0000-0000-0000-00000000ffff"] })).rejects.toThrow(/PRODUCT_NOT_FOUND/);
    await expect(post(U.buyer, "dup", { listings: [LISTING.tea, LISTING.tea] })).rejects.toThrow(/DUPLICATE_PRODUCT/);
  });

  it("nobody writes the tables directly", async () => {
    await expect(t.as(U.buyer, `insert into public.posts (author_id, caption) values ('${U.buyer}', 'sneaky')`)).rejects.toThrow();
    await expect(t.as(U.buyer, `update public.posts set like_count = 999`)).rejects.toThrow();
    await expect(t.as(U.buyer, `delete from public.posts`)).rejects.toThrow();
    await expect(t.as(U.buyer, `insert into public.post_likes (post_id, user_id) select id, '${U.buyer}' from public.posts limit 1`)).rejects.toThrow();
    await expect(t.as(U.buyer, `insert into public.user_follows (follower_id, followee_id) values ('${U.buyer}', '${U.other}')`)).rejects.toThrow();
  });

  it("suspended accounts can't post or comment", async () => {
    await t.admin(`update public.profiles set suspended_at = now() where id = '${U.other}'`);
    await expect(post(U.other, "hello")).rejects.toThrow(/SUSPENDED/);
    const [{ id }] = await feed(null);
    await expect(t.as(U.other, `select public.add_post_comment('${id}', 'hi')`)).rejects.toThrow(/SUSPENDED/);
    await t.admin(`update public.profiles set suspended_at = null where id = '${U.other}'`);
  });
});

describe("editing and deleting", () => {
  it("only the author edits; edited posts are marked", async () => {
    const id = await post(U.buyer, "Typo here");
    await t.as(U.buyer, `select public.edit_post('${id}', 'Fixed', array['${LISTING.tea}']::uuid[])`);
    const [row] = await t.as<{ caption: string; edited_at: string | null; listing_ids: string[] }>(U.buyer, `select caption, edited_at, listing_ids from public.feed_posts('one', '${id}')`);
    expect(row.caption).toBe("Fixed");
    expect(row.edited_at).not.toBeNull();
    expect(row.listing_ids).toEqual([LISTING.tea]);
    await expect(t.as(U.other, `select public.edit_post('${id}', 'Hacked')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.admin, `select public.edit_post('${id}', 'Admin rewrite')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(null, `select public.edit_post('${id}', 'Anon')`)).rejects.toThrow();
  });

  it("only the author deletes; the photo files come back so the app can remove them", async () => {
    const id = await post(U.buyer, "Delete me", { images: [`${U.buyer}/posts/del.webp`] });
    await t.as(U.other, `select public.toggle_post_like('${id}')`);
    await expect(t.as(U.other, `select * from public.delete_post('${id}')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.moderator, `select * from public.delete_post('${id}')`)).rejects.toThrow(/NOT_ALLOWED/);
    const files = await t.as<{ delete_post: string }>(U.buyer, `select * from public.delete_post('${id}')`);
    expect(files.map((f) => f.delete_post)).toEqual([`${U.buyer}/posts/del.webp`]);
    expect(await t.admin(`select 1 from public.posts where id = '${id}'`)).toHaveLength(0);
    expect(await t.admin(`select 1 from public.post_likes where post_id = '${id}'`)).toHaveLength(0);
  });
});

describe("likes, saves and shares", () => {
  it("likes toggle with a correct count", async () => {
    const id = await post(U.seller, "Like me");
    const like = (who: string) => t.as<{ liked: boolean; like_count: string }>(who, `select * from public.toggle_post_like('${id}')`);
    expect((await like(U.buyer))[0]).toMatchObject({ liked: true });
    const [r] = await like(U.other);
    expect(Number(r.like_count)).toBe(2);
    const [r2] = await like(U.buyer);
    expect([r2.liked, Number(r2.like_count)]).toEqual([false, 1]);
    expect((await feed(U.other, "one", id))[0].liked).toBe(true);
    expect((await feed(U.buyer, "one", id))[0].liked).toBe(false);
    await expect(t.as(null, `select * from public.toggle_post_like('${id}')`)).rejects.toThrow();
  });

  it("saves are private and listed newest-saved first", async () => {
    const a = await post(U.seller, "Save A");
    const b = await post(U.seller, "Save B");
    await t.as(U.buyer, `select public.toggle_post_save('${b}')`);
    await t.admin(`update public.post_saves set created_at = now() - interval '1 minute' where post_id = '${b}'`);
    await t.as(U.buyer, `select public.toggle_post_save('${a}')`);
    expect((await feed(U.buyer, "saved")).map((r) => r.id)).toEqual([a, b]);
    expect(await feed(U.other, "saved")).toHaveLength(0);
    expect(await t.as(U.other, `select * from public.post_saves`)).toHaveLength(0);
    await expect(feed(null, "saved")).rejects.toThrow(/NOT_SIGNED_IN/);
    const [{ toggle_post_save }] = await t.as<{ toggle_post_save: boolean }>(U.buyer, `select public.toggle_post_save('${a}')`);
    expect(toggle_post_save).toBe(false);
  });

  it("shares are counted, also for visitors", async () => {
    const id = await post(U.seller, "Share me");
    await t.as(null, `select public.record_post_share('${id}')`);
    await t.as(U.buyer, `select public.record_post_share('${id}')`);
    expect(Number((await feed(null, "one", id))[0].share_count)).toBe(2);
  });
});

describe("comments and replies", () => {
  let p: string;
  let top: string;
  it("people comment and reply; a reply to a reply stays under the top comment; authors are told", async () => {
    p = await post(U.seller, "Ask me anything");
    [{ id: top }] = await t.as<{ id: string }>(U.buyer, `select public.add_post_comment('${p}', 'Is it new?') as id`);
    const [{ id: reply }] = await t.as<{ id: string }>(U.seller, `select public.add_post_comment('${p}', 'Yes, sealed.', '${top}') as id`);
    const [{ id: deep }] = await t.as<{ id: string }>(U.other, `select public.add_post_comment('${p}', 'Price?', '${reply}') as id`);
    const [d] = await t.admin<{ parent_id: string }>(`select parent_id from public.post_comments where id = '${deep}'`);
    expect(d.parent_id).toBe(top);
    expect(Number((await feed(null, "one", p))[0].comment_count)).toBe(3);
    const tops = await t.as<{ id: string; reply_count: string }>(null, `select * from public.post_comment_list('${p}')`);
    expect(tops.map((c) => [c.id, Number(c.reply_count)])).toEqual([[top, 2]]);
    const replies = await t.as<{ body: string; is_post_author: boolean }>(null, `select * from public.post_comment_list('${p}', '${top}')`);
    expect(replies.map((r) => [r.body, r.is_post_author])).toEqual([["Yes, sealed.", true], ["Price?", false]]);
    expect((await notes(U.seller, "post_comment")).length).toBe(2); // buyer and other commented on the seller's post
    expect((await notes(U.buyer, "post_comment_reply")).length).toBe(2);
    await expect(t.as(U.buyer, `select public.add_post_comment('${p}', '   ')`)).rejects.toThrow(/INVALID_COMMENT/);
    await expect(t.as(null, `select public.add_post_comment('${p}', 'anon')`)).rejects.toThrow();
  });

  it("comment pages don't repeat or skip", async () => {
    const page = await post(U.seller, "Many comments");
    for (let i = 0; i < 7; i++) await t.as(U.buyer, `select public.add_post_comment('${page}', 'c${i}')`);
    const seen: string[] = [];
    let cursor = "";
    for (;;) {
      const rows = await t.as<{ id: string; body: string; created_at: string }>(
        null,
        `select id, body, created_at from public.post_comment_list('${page}', null, 3${cursor})`,
      );
      if (!rows.length) break;
      seen.push(...rows.map((r) => r.body));
      const last = rows[rows.length - 1];
      cursor = `, '${new Date(last.created_at).toISOString()}', '${last.id}'`;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });

  it("only the comment's author edits it; the author or the post's author deletes it", async () => {
    const [{ id: c }] = await t.as<{ id: string }>(U.other, `select public.add_post_comment('${p}', 'spam spam') as id`);
    await expect(t.as(U.buyer, `select public.edit_post_comment('${c}', 'changed')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.seller, `select public.edit_post_comment('${c}', 'changed')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.other, `select public.edit_post_comment('${c}', 'nice phone')`);
    expect((await t.admin<{ body: string }>(`select body from public.post_comments where id = '${c}'`))[0].body).toBe("nice phone");
    await expect(t.as(U.buyer, `select public.delete_post_comment('${c}')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.seller, `select public.delete_post_comment('${c}')`); // the post's author
    // deleting the top comment takes its replies and fixes the count
    await t.as(U.buyer, `select public.delete_post_comment('${top}')`);
    expect(Number((await feed(null, "one", p))[0].comment_count)).toBe(0);
    expect(await t.admin(`select 1 from public.post_comments where post_id = '${p}'`)).toHaveLength(0);
  });
});

describe("following and feeds", () => {
  it("people follow and unfollow others (not themselves); the person is told", async () => {
    await expect(t.as(U.buyer, `select * from public.toggle_user_follow('${U.buyer}')`)).rejects.toThrow(/OWN_ACCOUNT/);
    const [a] = await t.as<{ following: boolean; follower_count: string }>(U.buyer, `select * from public.toggle_user_follow('${U.other}')`);
    expect([a.following, Number(a.follower_count)]).toEqual([true, 1]);
    expect((await notes(U.other, "new_follower")).length).toBe(1);
    const [prof] = await t.as<{ follower_count: string; following: boolean; follows_me: boolean }>(U.other, `select * from public.social_profile('${U.buyer}')`);
    expect(prof.follows_me).toBe(true);
    const [mine] = await t.as<{ following: boolean }>(U.buyer, `select * from public.social_profile('${U.other}')`);
    expect(mine.following).toBe(true);
  });

  it("Following shows people and stores I follow, newest first; For you boosts them", async () => {
    await t.admin(`delete from public.posts`);
    const otherPost = await post(U.other, "from someone I follow");
    const storePost = await post(U.seller, "from a store I follow", { asStore: true });
    const stranger = await post(U.seller, "personal post by the seller, not followed");
    await t.as(U.buyer, `select * from public.toggle_store_follow('${STORE.phones}')`);
    await t.admin(`update public.posts set created_at = now() - interval '10 hours' where id = '${otherPost}'`);
    await t.admin(`update public.posts set created_at = now() - interval '5 hours' where id = '${storePost}'`);

    const following = await feed(U.buyer, "following");
    expect(following.map((r) => r.id)).toEqual([storePost, otherPost]);
    expect(following.every((r) => r.following_author)).toBe(true);
    await expect(feed(null, "following")).rejects.toThrow(/NOT_SIGNED_IN/);

    // For you: the 10-hour-old followed post (+24 h) ranks above the brand-new stranger post
    const forYou = await feed(U.buyer);
    expect(forYou.map((r) => r.id)).toEqual([storePost, otherPost, stranger]);
    // A visitor follows nobody: plain newest first
    expect((await feed(null)).map((r) => r.id)).toEqual([stranger, storePost, otherPost]);
    // profile and store pages
    expect((await feed(null, "user", U.seller)).map((r) => r.id)).toEqual([stranger]);
    expect((await feed(null, "store", STORE.phones)).map((r) => r.id)).toEqual([storePost]);
  });

  it("feed pages don't repeat or skip", async () => {
    for (let i = 0; i < 9; i++) await post(U.seller, `bulk ${i}`);
    const all = (await t.as<FeedRow>(U.buyer, `select * from public.feed_posts('for_you', null, 30)`)).map((r) => r.id);
    const seen: string[] = [];
    let extra = ", 4";
    for (;;) {
      const rows = await feed(U.buyer, "for_you", null, extra);
      if (!rows.length) break;
      seen.push(...rows.map((r) => r.id));
      const last = rows[rows.length - 1];
      extra = `, 4, ${last.score}::double precision, '${last.id}'`;
    }
    expect(seen).toEqual(all);
    expect(new Set(seen).size).toBe(12);
  });

  it("refuses unknown feed modes", async () => {
    await expect(feed(null, "everything")).rejects.toThrow(/INVALID_MODE/);
  });
});

describe("blocking", () => {
  let sellerPost: string;
  let buyerPost: string;
  it("blocking hides both people's posts and comments from each other and removes follows", async () => {
    sellerPost = await post(U.seller, "seller post");
    buyerPost = await post(U.buyer, "buyer post");
    await t.as(U.buyer, `select public.add_post_comment('${sellerPost}', 'buyer comment')`);
    await t.as(U.seller, `select * from public.toggle_user_follow('${U.buyer}')`);

    await t.as(U.seller, `select public.set_user_block('${U.buyer}', true)`);
    const ids = (rows: FeedRow[]) => rows.map((r) => r.id);
    expect(ids(await feed(U.seller))).not.toContain(buyerPost);
    expect(ids(await feed(U.buyer))).not.toContain(sellerPost);
    expect(await t.as(U.buyer, `select * from public.posts where author_id = '${U.seller}'`)).toHaveLength(0);
    expect(await t.as(U.seller, `select * from public.post_comment_list('${sellerPost}')`)).toHaveLength(0);
    expect(await t.as(U.seller, `select * from public.post_comments where user_id = '${U.buyer}'`)).toHaveLength(0);
    // other people still see everything
    expect(ids(await feed(U.other))).toEqual(expect.arrayContaining([sellerPost, buyerPost]));
    // follows are gone both ways, people and stores
    expect(await t.admin(`select 1 from public.user_follows where follower_id in ('${U.seller}', '${U.buyer}') and followee_id in ('${U.seller}', '${U.buyer}')`)).toHaveLength(0);
    expect(await t.admin(`select 1 from public.store_follows where user_id = '${U.buyer}' and store_id = '${STORE.phones}'`)).toHaveLength(0);
    expect(Number((await t.admin<{ followers: string }>(`select followers from public.stores where id = '${STORE.phones}'`))[0].followers)).toBe(0);
  });

  it("blocked people can't like, save, comment on or follow each other; the blocker's profile is hidden", async () => {
    await expect(t.as(U.buyer, `select * from public.toggle_post_like('${sellerPost}')`)).rejects.toThrow(/POST_NOT_FOUND/);
    await expect(t.as(U.buyer, `select public.toggle_post_save('${sellerPost}')`)).rejects.toThrow(/POST_NOT_FOUND/);
    await expect(t.as(U.buyer, `select public.add_post_comment('${sellerPost}', 'hey')`)).rejects.toThrow(/POST_NOT_FOUND/);
    await expect(t.as(U.seller, `select public.add_post_comment('${buyerPost}', 'hey')`)).rejects.toThrow(/POST_NOT_FOUND/);
    await expect(t.as(U.buyer, `select * from public.toggle_user_follow('${U.seller}')`)).rejects.toThrow(/USER_NOT_FOUND/);
    expect(await t.as(U.buyer, `select * from public.social_profile('${U.seller}')`)).toHaveLength(0);
    const [p] = await t.as<{ blocked_by_me: boolean }>(U.seller, `select * from public.social_profile('${U.buyer}')`);
    expect(p.blocked_by_me).toBe(true);
    expect((await t.as<{ user_id: string }>(U.seller, `select * from public.my_blocked_users()`)).map((r) => r.user_id)).toEqual([U.buyer]);
    expect(await t.as(U.buyer, `select * from public.user_blocks`)).toHaveLength(0); // the blocked person can't see the list
  });

  it("unblocking shows everything again", async () => {
    await t.as(U.seller, `select public.set_user_block('${U.buyer}', false)`);
    expect((await feed(U.buyer)).map((r) => r.id)).toContain(sellerPost);
    await expect(t.as(U.seller, `select public.set_user_block('${U.seller}', true)`)).rejects.toThrow(/OWN_ACCOUNT/);
  });
});

describe("reports and staff", () => {
  let bad: string;
  let badComment: string;
  it("people report posts and comments (not their own, once each)", async () => {
    bad = await post(U.other, "Buy fake gold here");
    [{ id: badComment }] = await t.as<{ id: string }>(U.other, `select public.add_post_comment('${bad}', 'dm me') as id`);
    await t.as(U.buyer, `select public.report_post('${bad}', 'scam', 'fake gold')`);
    await t.as(U.buyer, `select public.report_post('${bad}', 'scam')`); // twice = still one
    await t.as(U.seller, `select public.report_post('${bad}', 'spam')`);
    await t.as(U.buyer, `select public.report_post('${badComment}', 'spam', null, true)`);
    await expect(t.as(U.other, `select public.report_post('${bad}', 'spam')`)).rejects.toThrow(/OWN_CONTENT/);
    await expect(t.as(U.buyer, `select public.report_post('${bad}', 'because')`)).rejects.toThrow(/INVALID_REASON/);
    await expect(t.as(null, `select public.report_post('${bad}', 'spam')`)).rejects.toThrow();
    expect(await t.admin(`select 1 from public.post_reports where post_id = '${bad}'`)).toHaveLength(2);
  });

  it("only staff see the queue and decide", async () => {
    await expect(t.as(U.buyer, `select * from public.staff_post_reports()`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.seller, `select public.staff_decide_post_report('${bad}', false, 'remove', 'Scam post removed')`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.buyer, `select public.staff_set_post_removed('${bad}', true, 'I do not like it')`)).rejects.toThrow(/NOT_ALLOWED/);
    expect(await t.as(U.buyer, `select * from public.post_reports where post_id = '${bad}'`)).toHaveLength(1); // only their own
    const queue = await t.as<{ target_kind: string; target_id: string; reports: string }>(U.moderator, `select * from public.staff_post_reports()`);
    expect(queue.map((r) => [r.target_kind, r.target_id, Number(r.reports)])).toEqual([
      ["post", bad, 2],
      ["comment", badComment, 1],
    ]);
  });

  it("staff remove with a reason: hidden, logged and the author is told", async () => {
    await expect(t.as(U.moderator, `select public.staff_decide_post_report('${bad}', false, 'remove', 'no')`)).rejects.toThrow(/REASON_REQUIRED/);
    await t.as(U.moderator, `select public.staff_decide_post_report('${badComment}', true, 'remove', 'Asking people to pay outside Marzeneb')`);
    await t.as(U.moderator, `select public.staff_decide_post_report('${bad}', false, 'remove', 'Counterfeit gold scam')`);
    expect(await feed(null, "one", bad)).toHaveLength(0);
    expect(await t.as(null, `select * from public.posts where id = '${bad}'`)).toHaveLength(0);
    // the author still sees their own removed post (to know why)
    const [own] = await t.as<{ status: string; removed_reason: string }>(U.other, `select status, removed_reason from public.posts where id = '${bad}'`);
    expect(own).toEqual({ status: "removed", removed_reason: "Counterfeit gold scam" });
    await expect(t.as(U.buyer, `select * from public.toggle_post_like('${bad}')`)).rejects.toThrow(/POST_NOT_FOUND/);
    const log = await t.admin<{ action: string }>(`select action from public.admin_audit_log where target_type = 'post' order by created_at`);
    expect(log.map((l) => l.action)).toEqual(["post.comment_removed", "post.removed"]);
    expect((await notes(U.other, "post_removed")).length).toBe(1);
    expect((await notes(U.other, "post_comment_removed")).length).toBe(1);
    expect(await t.as(U.moderator, `select * from public.staff_post_reports()`)).toHaveLength(0);
  });

  it("staff can dismiss reports, and restore a removed post", async () => {
    const ok = await post(U.other, "Honest post");
    await t.as(U.buyer, `select public.report_post('${ok}', 'other')`);
    await t.as(U.moderator, `select public.staff_decide_post_report('${ok}', false, 'dismiss', 'Nothing wrong with it')`);
    expect((await feed(null, "one", ok))).toHaveLength(1);
    await t.as(U.admin, `select public.staff_set_post_removed('${bad}', false, 'Appeal accepted after review')`);
    expect(await feed(null, "one", bad)).toHaveLength(1);
  });
});
