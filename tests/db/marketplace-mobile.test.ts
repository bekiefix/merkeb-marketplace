// MARKETPLACE FOR THE MOBILE APP — specifications, product city, product reports (migration 0047),
// and the ownership rules the app relies on.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

const specs = (list: { name: string; value: string }[]) => `'${JSON.stringify(list).replace(/'/g, "''")}'::jsonb`;

describe("products made on the website appear in the app's queries", () => {
  it("a visitor sees the existing active products with their store, category and newest first", async () => {
    const rows = await t.as<{ id: string; store_name: string; category: string }>(
      null,
      `select l.id, s.name as store_name, c.name as category
         from public.listings l join public.stores s on s.id = l.store_id join public.categories c on c.id = l.category_id
        order by l.created_at desc`,
    );
    expect(rows.map((r) => r.id).sort()).toEqual([LISTING.phone, LISTING.ebook, LISTING.tea].sort());
    expect(rows.find((r) => r.id === LISTING.phone)?.store_name).toBe("Phone Store");
  });

  it("existing products start with no specifications and no city of their own", async () => {
    const [r] = await t.as<{ specifications: unknown; city: string | null }>(null, `select specifications, city from public.listings where id = '${LISTING.phone}'`);
    expect(r.specifications).toEqual([]);
    expect(r.city).toBeNull();
  });
});

describe("specifications", () => {
  it("the owner can save specifications on a physical product", async () => {
    await t.as(U.seller, `update public.listings set specifications = ${specs([{ name: "Storage", value: "128 GB" }, { name: "Colour", value: "Black" }])} where id = '${LISTING.phone}'`);
    const [r] = await t.as<{ specifications: { name: string }[] }>(null, `select specifications from public.listings where id = '${LISTING.phone}'`);
    expect(r.specifications.map((s) => s.name)).toEqual(["Storage", "Colour"]);
  });

  it("badly shaped, too long or too many specifications are refused", async () => {
    const bad = [
      `'{"Storage":"128"}'::jsonb`,
      specs([{ name: "", value: "x" }]),
      specs([{ name: "Storage", value: "x".repeat(121) }]),
      specs(Array.from({ length: 21 }, (_, i) => ({ name: `n${i}`, value: "v" }))),
      `'[{"name":"a","value":"b","extra":"c"}]'::jsonb`,
      `'[{"name":"a","value":5}]'::jsonb`,
    ];
    for (const value of bad) {
      await expect(t.as(U.seller, `update public.listings set specifications = ${value} where id = '${LISTING.phone}'`)).rejects.toThrow();
    }
  });

  it("digital products can't have specifications (their text is checked by staff)", async () => {
    await expect(t.as(U.seller, `update public.listings set specifications = ${specs([{ name: "Pages", value: "120" }])} where id = '${LISTING.ebook}'`)).rejects.toThrow();
  });
});

describe("sellers can't change another seller's products", () => {
  it("an update of someone else's product changes nothing", async () => {
    await t.as(U.seller, `update public.listings set title = 'Hijacked', price_minor = 1, specifications = ${specs([{ name: "x", value: "y" }])}, city = 'Adama' where id = '${LISTING.tea}'`);
    const [r] = await t.admin<{ title: string; price_minor: number; city: string | null }>(`select title, price_minor, city from public.listings where id = '${LISTING.tea}'`);
    expect(r).toEqual({ title: "Green tea leaves", price_minor: 50000, city: null });
  });

  it("a seller can't add a product to someone else's store, or move a product to their store", async () => {
    const [cat] = await t.admin<{ id: number }>(`select id from public.categories where slug = 'phones'`);
    await expect(
      t.as(U.seller, `insert into public.listings (store_id, department, category_id, title, slug, price_minor, status, stock_quantity, condition) values ('${STORE.tea}', 'physical', ${cat.id}, 'Fake tea', 'fake-tea-zz11', 100, 'active', 1, 'new')`),
    ).rejects.toThrow();
    await expect(t.as(U.seller, `update public.listings set store_id = '${STORE.phones}' where id = '${LISTING.tea}'`)).rejects.toThrow();
  });

  it("a seller can't add photos to someone else's product, and nobody can delete products", async () => {
    await expect(
      t.as(U.seller, `insert into public.listing_images (listing_id, store_id, path, thumb_path, width, height, position) values ('${LISTING.tea}', '${STORE.tea}', '${STORE.tea}/${LISTING.tea}/a.webp', '${STORE.tea}/${LISTING.tea}/a_thumb.webp', 100, 100, 0)`),
    ).rejects.toThrow();
    await expect(t.as(U.other, `delete from public.listings where id = '${LISTING.tea}'`)).rejects.toThrow();
  });

  it("a seller can create a product in their own store with a city and specifications", async () => {
    const [cat] = await t.admin<{ id: number }>(`select id from public.categories where slug = 'phones'`);
    const [row] = await t.as<{ id: string }>(
      U.seller,
      `insert into public.listings (store_id, department, category_id, title, slug, description, price_minor, status, stock_quantity, condition, delivery_note, city, specifications)
       values ('${STORE.phones}', 'physical', ${cat.id}, 'Phone Y 64 GB', 'phone-y-gh78', 'Barely used', 80000, 'active', 2, 'used', 'Delivery in Addis 1–2 days', 'Adama', ${specs([{ name: "Storage", value: "64 GB" }])})
       returning id`,
    );
    const visible = await t.as(null, `select id from public.listings where id = '${row.id}'`);
    expect(visible).toHaveLength(1);
  });
});

describe("product city in search", () => {
  it("a product's own city wins over the store's city", async () => {
    await t.admin(`update public.stores set city = 'Addis Ababa'`);
    const adama = await t.as<{ listing_id: string }>(null, `select listing_id from public.search_listings(city => 'adama')`);
    expect(adama).toHaveLength(1);
    const addis = await t.as<{ listing_id: string }>(null, `select listing_id from public.search_listings(city => 'Addis Ababa')`);
    expect(addis.map((r) => r.listing_id).sort()).toEqual([LISTING.phone, LISTING.ebook, LISTING.tea].sort());
  });

  it("the city list includes store and product cities", async () => {
    const rows = await t.as<{ city: string }>(null, `select city from public.listing_cities()`);
    expect(rows.map((r) => r.city)).toEqual(["Adama", "Addis Ababa"]);
  });

  it("search still finds words, filters by price and sorts", async () => {
    const rows = await t.as<{ listing_id: string }>(null, `select listing_id from public.search_listings(q => 'phone', sort => 'price-asc')`);
    expect(rows[rows.length - 1].listing_id).toBe(LISTING.phone);
    const cheap = await t.as<{ listing_id: string }>(null, `select listing_id from public.search_listings(max_price => 60000)`);
    expect(cheap.map((r) => r.listing_id).sort()).toEqual([LISTING.ebook, LISTING.tea].sort());
  });
});

describe("product reports", () => {
  it("visitors can't report, and you can't report your own product", async () => {
    await expect(t.as(null, `select public.report_listing('${LISTING.tea}', 'scam')`)).rejects.toThrow();
    await expect(t.as(U.other, `select public.report_listing('${LISTING.tea}', 'scam')`)).rejects.toThrow(/OWN_LISTING/);
    await expect(t.as(U.buyer, `select public.report_listing('${LISTING.tea}', 'boring')`)).rejects.toThrow(/INVALID_REASON/);
  });

  it("a buyer can report a product once; reports stay private", async () => {
    await t.as(U.buyer, `select public.report_listing('${LISTING.tea}', 'counterfeit', 'Looks fake')`);
    await t.as(U.buyer, `select public.report_listing('${LISTING.tea}', 'scam')`); // ignored: already open
    await t.as(U.seller, `select public.report_listing('${LISTING.tea}', 'scam')`);
    expect(await t.as(U.buyer, `select * from public.listing_reports`)).toHaveLength(1);
    expect(await t.as(U.other, `select * from public.listing_reports`)).toHaveLength(0);
    await expect(t.as(U.buyer, `insert into public.listing_reports (listing_id, reporter_id, reason) values ('${LISTING.phone}', '${U.buyer}', 'scam')`)).rejects.toThrow();
  });

  it("only staff see the queue", async () => {
    await expect(t.as(U.buyer, `select * from public.staff_listing_reports()`)).rejects.toThrow(/NOT_ALLOWED/);
    const [q] = await t.as<{ listing_id: string; reports: number; reasons: string[] }>(U.moderator, `select * from public.staff_listing_reports()`);
    expect(q.listing_id).toBe(LISTING.tea);
    expect(Number(q.reports)).toBe(2);
    expect(q.reasons.sort()).toEqual(["counterfeit", "scam"]);
  });

  it("staff can dismiss reports (with a reason) and the product stays", async () => {
    await expect(t.as(U.moderator, `select public.staff_decide_listing_report('${LISTING.tea}', 'dismiss', '')`)).rejects.toThrow();
    await t.as(U.moderator, `select public.staff_decide_listing_report('${LISTING.tea}', 'dismiss', 'Genuine product')`);
    expect(await t.as(U.moderator, `select * from public.staff_listing_reports()`)).toHaveLength(0);
    const [l] = await t.admin<{ status: string }>(`select status from public.listings where id = '${LISTING.tea}'`);
    expect(l.status).toBe("active");
  });

  it("staff can remove a reported product; the owner is told and can't edit it back", async () => {
    await t.as(U.buyer, `select public.report_listing('${LISTING.tea}', 'prohibited_item')`);
    await t.as(U.moderator, `select public.staff_decide_listing_report('${LISTING.tea}', 'remove', 'Not allowed on Marzeneb')`);
    const [l] = await t.admin<{ status: string }>(`select status from public.listings where id = '${LISTING.tea}'`);
    expect(l.status).toBe("removed");
    const n = await t.as(U.other, `select id from public.notifications where kind = 'listing_removed'`);
    expect(n).toHaveLength(1);
    await t.as(U.other, `update public.listings set status = 'active' where id = '${LISTING.tea}'`);
    const [after] = await t.admin<{ status: string }>(`select status from public.listings where id = '${LISTING.tea}'`);
    expect(after.status).toBe("removed");
    await expect(t.as(U.buyer, `select public.report_listing('${LISTING.tea}', 'scam')`)).rejects.toThrow(/LISTING_NOT_FOUND/);
  });
});

describe("favorites (existing wishlist rules)", () => {
  it("a buyer can save and remove a product; a seller can't save their own", async () => {
    await t.as(U.buyer, `insert into public.wishlist_items (user_id, listing_id) values ('${U.buyer}', '${LISTING.phone}')`);
    expect(await t.as(U.buyer, `select * from public.wishlist_items`)).toHaveLength(1);
    expect(await t.as(U.other, `select * from public.wishlist_items`)).toHaveLength(0);
    await t.as(U.buyer, `delete from public.wishlist_items where listing_id = '${LISTING.phone}'`);
    expect(await t.as(U.buyer, `select * from public.wishlist_items`)).toHaveLength(0);
    await expect(t.as(U.seller, `insert into public.wishlist_items (user_id, listing_id) values ('${U.seller}', '${LISTING.phone}')`)).rejects.toThrow();
  });
});
