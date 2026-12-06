// DIGITAL PRODUCTS — staff review before they go live, edits wait for
// approval while the old version stays live, and the seller approves each
// buyer's download.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

const listing = async (id: string) =>
  (await t.admin<{ status: string; review_status: string; title: string; description: string | null; pending_changes: Record<string, string> | null }>(
    `select status, review_status, title, description, pending_changes from public.listings where id = '${id}'`))[0];
const queue = () => t.as<{ listing_id: string; kind: string; title: string; pending: Record<string, unknown> }>(U.moderator, `select * from public.staff_digital_review_queue()`);
const publicView = (id: string) => t.as<{ title: string }>(null, `select title from public.listings where id = '${id}'`);

let ebook2 = "";

describe("a new digital product", () => {
  it("is held for review when the seller publishes it", async () => {
    const [cat] = await t.admin<{ id: number }>(`select id from public.categories where slug = 'ebooks'`);
    [{ id: ebook2 }] = await t.as<{ id: string }>(U.seller,
      `insert into public.listings (store_id, department, category_id, title, slug, description, price_minor, status)
       values ('${STORE.phones}', 'digital', ${cat.id}, 'Excel course', 'excel-course-aa11', 'Learn Excel in 10 lessons', 20000, 'active') returning id`);
    const l = await listing(ebook2);
    expect([l.status, l.review_status]).toEqual(["draft", "pending"]);
    expect(await publicView(ebook2)).toEqual([]);
    expect((await queue()).map((q) => [q.listing_id, q.kind])).toEqual([[ebook2, "new"]]);
  });

  it("only staff review; a rejection sends it back to the seller", async () => {
    await expect(t.as(U.seller, `select * from public.staff_digital_review_queue()`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.seller, `select public.staff_approve_digital('${ebook2}')`)).rejects.toThrow(/NOT_ALLOWED/);
    await t.as(U.moderator, `select * from public.staff_reject_digital('${ebook2}', 'Add the table of contents to the description')`);
    expect((await listing(ebook2)).review_status).toBe("rejected");
    const notes = await t.admin(`select 1 from public.notifications where user_id = '${U.seller}' and kind = 'listing_rejected'`);
    expect(notes.length).toBe(1);
    // the seller fixes it and publishes again
    await t.as(U.seller, `update public.listings set description = 'Lessons 1–10: tables, formulas, charts', status = 'active' where id = '${ebook2}'`);
    expect((await listing(ebook2)).review_status).toBe("pending");
  });

  it("goes live after approval", async () => {
    await t.as(U.admin, `select public.staff_approve_digital('${ebook2}')`);
    const l = await listing(ebook2);
    expect([l.status, l.review_status]).toEqual(["active", "approved"]);
    expect((await publicView(ebook2)).length).toBe(1);
    expect(await queue()).toEqual([]);
  });
});

describe("editing an approved digital product", () => {
  it("keeps the approved title and description live until staff approve the change", async () => {
    await t.as(U.seller, `update public.listings set title = 'Excel MASTER course', description = 'New text', price_minor = 25000 where id = '${ebook2}'`);
    let l = await listing(ebook2);
    expect(l.title).toBe("Excel course");
    expect(l.pending_changes?.title).toBe("Excel MASTER course");
    expect((await publicView(ebook2))[0].title).toBe("Excel course");
    const price = async () => Number((await t.admin<{ price_minor: string }>(`select price_minor from public.listings where id = '${ebook2}'`))[0].price_minor);
    expect(await price()).toBe(20000); // the price waits for review too
    const [q] = await queue();
    expect(q).toMatchObject({ kind: "changes", title: "Excel course" });
    expect(q.pending).toMatchObject({ title: "Excel MASTER course", description: "New text", price_minor: 25000 });

    await t.as(U.moderator, `select public.staff_approve_digital('${ebook2}')`);
    l = await listing(ebook2);
    expect([l.title, l.description, l.pending_changes]).toEqual(["Excel MASTER course", "New text", null]);
    expect(await price()).toBe(25000);
  });

  it("new photos and files stay hidden until approved; rejected ones are removed", async () => {
    await t.as(U.seller, `insert into public.listing_images (listing_id, store_id, path, thumb_path, position)
      values ('${ebook2}', '${STORE.phones}', '${STORE.phones}/${ebook2}/cover.webp', '${STORE.phones}/${ebook2}/cover-t.webp', 0)`);
    await t.as(U.seller, `insert into public.listing_files (listing_id, store_id, path, file_name, size_bytes, mime_type)
      values ('${ebook2}', '${STORE.phones}', '${STORE.phones}/${ebook2}/v2.pdf', 'excel-v2.pdf', 1000, 'application/pdf')`);
    expect(await t.as(null, `select * from public.listing_images where listing_id = '${ebook2}'`)).toEqual([]);
    expect((await t.as(U.seller, `select * from public.listing_images where listing_id = '${ebook2}'`)).length).toBe(1);
    expect((await queue()).length).toBe(1);

    const gone = await t.as<{ bucket: string; path: string }>(U.moderator, `select * from public.staff_reject_digital('${ebook2}', 'The cover photo is blurry')`);
    expect(gone.map((g) => g.bucket).sort()).toEqual(["digital-files", "listing-images", "listing-images"]);
    expect((await listing(ebook2)).status).toBe("active"); // the approved version stays live
    expect(await t.admin(`select 1 from public.listing_images where listing_id = '${ebook2}'`)).toEqual([]);
  });
});

describe("downloads need the seller's approval", () => {
  it("the buyer can't see or download the file until the seller approves", async () => {
    await t.admin(`insert into public.listing_files (listing_id, store_id, path, file_name, size_bytes, mime_type)
      values ('${LISTING.ebook}', '${STORE.phones}', '${STORE.phones}/${LISTING.ebook}/guide.pdf', 'guide.pdf', 1000, 'application/pdf')`);
    const order = await t.paidOrder(U.buyer, [[LISTING.ebook, 1]]);
    const so = order.byStore(STORE.phones);
    const [s1] = await t.admin<{ status: string }>(`select status from public.seller_orders where id = '${so}'`);
    expect(s1.status).toBe("paid"); // no longer delivered automatically
    expect(await t.as(U.buyer, `select * from public.listing_files where listing_id = '${LISTING.ebook}'`)).toEqual([]);
    const [f] = await t.admin<{ id: string }>(`select id from public.listing_files where listing_id = '${LISTING.ebook}'`);
    await expect(t.as(U.buyer, `select * from public.request_download('${f.id}')`)).rejects.toThrow(/NOT_ALLOWED/);

    await expect(t.as(U.other, `select public.seller_approve_download('${so}')`)).rejects.toThrow(/ORDER_NOT_FOUND/);
    await t.as(U.seller, `select public.seller_approve_download('${so}')`);
    const [s2] = await t.admin<{ status: string; download_approved_at: string | null }>(`select status, download_approved_at from public.seller_orders where id = '${so}'`);
    expect(s2.status).toBe("delivered");
    expect(s2.download_approved_at).not.toBeNull();
    expect((await t.as(U.buyer, `select * from public.request_download('${f.id}')`)).length).toBe(1);
  });

  it("marking a digital order delivered also approves the download", async () => {
    const order = await t.paidOrder(U.buyer, [[LISTING.ebook, 1]]);
    const so = order.byStore(STORE.phones);
    await t.as(U.seller, `select public.seller_update_order_status('${so}', 'delivered')`);
    const [s] = await t.admin<{ download_approved_at: string | null }>(`select download_approved_at from public.seller_orders where id = '${so}'`);
    expect(s.download_approved_at).not.toBeNull();
  });
});

describe("pausing", () => {
  it("doesn't need review", async () => {
    await t.as(U.seller, `update public.listings set status = 'paused' where id = '${ebook2}'`);
    expect((await listing(ebook2)).status).toBe("paused");
    await t.as(U.seller, `update public.listings set status = 'active' where id = '${ebook2}'`);
    expect((await listing(ebook2)).status).toBe("active");
  });
});
