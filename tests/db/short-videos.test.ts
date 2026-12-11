// UPLOADED SHORT VIDEOS (0049): sellers upload through the server to
// Cloudflare Stream; only the server (with its secret) can attach the
// Cloudflare id or mark the video ready; nobody sees a video before it's ready.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
const SECRET = "test-server-secret-0123456789-abcdefghijklmnop";
const HOST = "customer-abc123.cloudflarestream.com";
const UID1 = "0123456789abcdef0123456789abcdef";
const UID2 = "fedcba9876543210fedcba9876543210";
beforeAll(async () => {
  t = await createTestDatabase();
  await t.admin(`select private.set_payment_server_secret('${SECRET}')`);
});

const start = (who: string | null, o: { bytes?: number; type?: string; secs?: number; title?: string; ids?: string[] } = {}) =>
  t.as<{ id: string }>(
    who,
    `select public.seller_start_video_upload(${o.bytes ?? 20_000_000}, '${o.type ?? "video/mp4"}', ${o.secs ?? 30}, '${o.title ?? "Phone X close-up"}', 'Look at it',
       array[${(o.ids ?? [LISTING.phone]).map((i) => `'${i}'`).join(",")}]::uuid[]) as id`,
  );
const attach = (secret: string, id: string, uid: string) => t.as(null, `select public.server_attach_video_upload('${secret}', '${id}', '${uid}')`);
const processed = (secret: string, uid: string, ready: boolean, secs: number | null, host: string | null, err: string | null = null) =>
  t.as<{ r: string }>(
    null,
    `select public.server_video_processed('${secret}', '${uid}', ${ready}, ${secs ?? "null"}, ${host ? `'${host}'` : "null"},
       'https://${HOST}/${uid}/thumbnails/thumbnail.jpg', ${err ? `'${err}'` : "null"}) as r`,
  );
const row = async (id: string) =>
  (await t.admin<{ status: string; video_ref: string; stream_host: string | null; failure_reason: string | null; thumbnail_url: string | null }>(
    `select status, video_ref, stream_host, failure_reason, thumbnail_url from public.store_videos where id = '${id}'`,
  ))[0];

describe("uploaded short videos", () => {
  let video: string;

  it("checks format, size, duration, title, store and tagged products", async () => {
    await expect(start(null)).rejects.toThrow();
    await expect(start(U.buyer)).rejects.toThrow(/STORE_NOT_FOUND/);
    await expect(start(U.seller, { type: "image/gif" })).rejects.toThrow(/VIDEO_FORMAT/);
    await expect(start(U.seller, { type: "application/x-msdownload" })).rejects.toThrow(/VIDEO_FORMAT/);
    await expect(start(U.seller, { bytes: 400_000_000 })).rejects.toThrow(/VIDEO_SIZE/);
    await expect(start(U.seller, { bytes: 100 })).rejects.toThrow(/VIDEO_SIZE/);
    await expect(start(U.seller, { secs: 181 })).rejects.toThrow(/VIDEO_DURATION/);
    await expect(start(U.seller, { secs: 1 })).rejects.toThrow(/VIDEO_DURATION/);
    await expect(start(U.seller, { title: " " })).rejects.toThrow(/INVALID_VIDEO/);
    await expect(start(U.seller, { ids: [LISTING.tea] })).rejects.toThrow(/NOT_YOUR_LISTING/);
    await expect(start(U.seller, { ids: [] })).rejects.toThrow(/TAG_1_TO_5/);
    [{ id: video }] = await start(U.seller, { ids: [LISTING.phone, LISTING.ebook] });
    const r = await row(video);
    expect(r.status).toBe("processing");
    expect(r.video_ref).toBe(`new-${video}`);
  });

  it("nobody but the owner sees a video before it is ready", async () => {
    expect(await t.as(null, `select id from public.store_videos where id = '${video}'`)).toHaveLength(0);
    expect(await t.as(U.buyer, `select id from public.store_videos where id = '${video}'`)).toHaveLength(0);
    expect(await t.as(U.seller, `select id from public.store_videos where id = '${video}'`)).toHaveLength(1);
    expect(await t.as(null, `select id from public.video_feed(30, 0, null, null, false, null, null, true)`)).toHaveLength(0);
    await expect(t.as(U.buyer, `select * from public.toggle_video_like('${video}')`)).rejects.toThrow(/VIDEO_NOT_FOUND/);
  });

  it("only the server can attach a Cloudflare id or mark it ready", async () => {
    await expect(attach("wrong-secret", video, UID1)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(attach(SECRET, video, "not-a-cloudflare-id")).rejects.toThrow(/INVALID_VIDEO/);
    // a seller can't write the row directly either
    await expect(t.as(U.seller, `update public.store_videos set status = 'active', video_ref = '${UID1}' where id = '${video}'`)).rejects.toThrow();
    await attach(SECRET, video, UID1);
    await expect(attach(SECRET, video, UID2)).rejects.toThrow(/VIDEO_NOT_FOUND/); // can't be re-pointed
    await expect(processed("wrong-secret", UID1, true, 30, HOST)).rejects.toThrow(/NOT_ALLOWED/);
    expect((await row(video)).status).toBe("processing");
  });

  it("still converting changes nothing; ready makes it visible, with a thumbnail, and tells followers", async () => {
    await t.as(U.buyer, `select * from public.toggle_store_follow('${STORE.phones}')`);
    expect((await processed(SECRET, UID1, false, null, null))[0].r).toBe("ignored");
    expect((await processed(SECRET, UID1, true, 30.5, "evil.example.com"))[0].r).toBe("failed");
    // a failed video stays failed (start again with a new one)
    await t.admin(`update public.store_videos set status = 'processing', failure_reason = null where id = '${video}'`);
    expect((await processed(SECRET, UID1, true, 30.5, HOST))[0].r).toBe("active");
    expect((await processed(SECRET, UID1, true, 30.5, HOST))[0].r).toBe("ignored"); // duplicate webhook
    const r = await row(video);
    expect([r.status, r.stream_host]).toEqual(["active", HOST]);
    expect(r.thumbnail_url).toBe(`https://${HOST}/${UID1}/thumbnails/thumbnail.jpg`);
    const feed = await t.as<{ id: string; platform: string; stream_host: string; listing_ids: string[]; owner_id: string }>(
      null,
      `select * from public.video_feed(30, 0, null, null, false, null, null, true)`,
    );
    expect(feed.map((f) => [f.id, f.platform, f.stream_host, f.owner_id])).toEqual([[video, "upload", HOST, U.seller]]);
    expect(feed[0].listing_ids).toEqual([LISTING.phone, LISTING.ebook]);
    const notes = await t.admin(`select 1 from public.notifications where user_id = '${U.buyer}' and kind = 'store_new_video'`);
    expect(notes).toHaveLength(1);
    // likes, comments and reports work like for link videos
    await t.as(U.buyer, `select * from public.toggle_video_like('${video}')`);
    await t.as(U.buyer, `select public.add_video_comment('${video}', 'Nice phone')`);
    await t.as(U.buyer, `select public.report_video('${video}', 'spam', 'test')`);
  });

  it("link videos are left out of the uploads-only feed but stay in the normal feed", async () => {
    await t.as(U.seller, `select public.seller_add_video('youtube', 'dQw4w9WgXcQ', false, 'Link video', null, null, array['${LISTING.phone}']::uuid[])`);
    expect(await t.as(null, `select id from public.video_feed(30, 0, null, null, false, null, null, true)`)).toHaveLength(1);
    expect(await t.as(null, `select id from public.video_feed(30)`)).toHaveLength(2);
  });

  it("blocked people don't see each other's videos", async () => {
    await t.as(U.other, `select public.set_user_block('${U.seller}', true)`);
    expect(await t.as(U.other, `select id from public.video_feed(30)`)).toHaveLength(0);
    await t.as(U.other, `select public.set_user_block('${U.seller}', false)`);
    expect(await t.as(U.other, `select id from public.video_feed(30)`)).toHaveLength(2);
  });

  it("Cloudflare errors and too-long videos fail with a reason the seller can read", async () => {
    const [{ id: a }] = await start(U.seller);
    await attach(SECRET, a, UID2);
    expect((await processed(SECRET, UID2, false, null, null, "ERR_NON_VIDEO"))[0].r).toBe("failed");
    expect((await row(a)).failure_reason).toBe("not_a_video");
    const [{ id: b }] = await start(U.seller);
    const uid3 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    await attach(SECRET, b, uid3);
    expect((await processed(SECRET, uid3, true, 600, HOST))[0].r).toBe("failed");
    expect((await row(b)).failure_reason).toBe("too_long");
    // the owner sees why
    const mine = await t.as<{ failure_reason: string }>(U.seller, `select failure_reason from public.store_videos where id = '${b}'`);
    expect(mine[0].failure_reason).toBe("too_long");
  });

  it("at most 3 unfinished uploads and 10 a day", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await start(U.seller))[0].id);
    await expect(start(U.seller)).rejects.toThrow(/UPLOADS_IN_PROGRESS/);
    // expired addresses stop counting as unfinished
    await t.admin(`update public.store_videos set upload_expires_at = now() - interval '1 minute' where id = '${ids[0]}'`);
    const [{ id: d }] = await start(U.seller);
    expect((await row(ids[0])).failure_reason).toBe("upload_expired");
    await t.as(U.seller, `select public.seller_cancel_video_upload('${d}')`);
    await t.as(U.seller, `select public.seller_cancel_video_upload('${ids[1]}')`);
    await t.as(U.seller, `select public.seller_cancel_video_upload('${ids[2]}')`);
    // cancelled uploads are deleted, so they don't count; fill today's 10 with failed ones
    const count = Number((await t.admin<{ n: string }>(`select count(*) n from public.store_videos where platform = 'upload'`))[0].n);
    await t.admin(`insert into public.store_videos (store_id, owner_id, platform, video_ref, title, status)
      select '${STORE.phones}', '${U.seller}', 'upload', 'new-' || gen_random_uuid(), 'x', 'failed' from generate_series(1, ${10 - count})`);
    await expect(start(U.seller)).rejects.toThrow(/TOO_MANY/);
  });

  it("another seller can't cancel, delete or edit my video", async () => {
    await expect(t.as(U.other, `select public.seller_cancel_video_upload('${video}')`)).rejects.toThrow(/VIDEO_NOT_FOUND/);
    await expect(t.as(U.other, `select public.seller_delete_video('${video}')`)).rejects.toThrow(/VIDEO_NOT_FOUND/);
    await expect(t.as(U.other, `select public.seller_update_video('${video}', 'Mine now', null, array['${LISTING.tea}']::uuid[])`)).rejects.toThrow(/VIDEO_NOT_FOUND/);
    // a ready video can't be "cancelled" by its owner either (delete it instead)
    await expect(t.as(U.seller, `select public.seller_cancel_video_upload('${video}')`)).rejects.toThrow(/VIDEO_NOT_FOUND/);
  });

  it("deleting an uploaded video queues its Cloudflare file for deletion (server only)", async () => {
    await t.as(U.seller, `select public.seller_delete_video('${video}')`);
    await expect(t.as(null, `select * from public.server_take_stream_deletions('nope')`)).rejects.toThrow(/NOT_ALLOWED/);
    const got = await t.as<{ server_take_stream_deletions: string }>(null, `select * from public.server_take_stream_deletions('${SECRET}')`);
    expect(got.map((g) => g.server_take_stream_deletions)).toContain(UID1);
    expect(await t.as(null, `select * from public.server_take_stream_deletions('${SECRET}')`)).toHaveLength(0);
    await t.as(null, `select public.server_requeue_stream_deletions('${SECRET}', array['${UID1}', 'bad'])`);
    expect(await t.admin(`select stream_uid from private.stream_deletions`)).toEqual([{ stream_uid: UID1 }]);
  });

  it("failed uploads older than a day are cleaned up, and their files queued", async () => {
    await t.admin(`update public.store_videos set created_at = now() - interval '2 days' where status = 'failed'`);
    const got = await t.as<{ server_take_stream_deletions: string }>(null, `select * from public.server_take_stream_deletions('${SECRET}')`);
    expect(await t.admin(`select id from public.store_videos where status = 'failed'`)).toHaveLength(0);
    expect(got.map((g) => g.server_take_stream_deletions).sort()).toEqual(["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", UID1, UID2].sort());
  });

  it("bug fix: link videos can be saved with a thumbnail again", async () => {
    await t.as(U.other, `select public.seller_add_video('tiktok', '7234567890123456789', true, 'Tea', null,
      'https://p16-sign.tiktokcdn.com/obj/abc.jpeg?x=1', array['${LISTING.tea}']::uuid[])`);
    await expect(
      t.as(U.other, `select public.seller_add_video('youtube', 'abcdefghijk', false, 'Bad', null, 'https://has space', array['${LISTING.tea}']::uuid[])`),
    ).rejects.toThrow(/INVALID_VIDEO/);
  });

  it("nobody reads the deletion list directly", async () => {
    await expect(t.as(U.admin, `select * from private.stream_deletions`)).rejects.toThrow();
  });
});
