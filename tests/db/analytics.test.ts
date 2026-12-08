// ANALYTICS: visit counter and the read-only reports.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, LISTING, STORE, U, type TestDb } from "./harness";

let t: TestDb;
const V1 = "a".repeat(32);
const V2 = "b".repeat(32);
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10); // Ethiopian date

type Report = {
  money: boolean;
  kpis: Record<string, number | null>;
  previous: Record<string, number | null>;
  series: { day: string; gmv?: number; orders: number; visitors: number }[];
  sales: Record<string, { name?: string; gmv?: number; orders?: number }[] | number | null>;
  traffic: { sources: { name: string; visits: number }[]; devices: { name: string }[]; funnel: { step: string; count: number | null }[]; hours: unknown[] };
  marketplace?: Record<string, unknown>;
  listings?: { id: string; views: number; orders: number; gmv: number }[];
  live: number;
};

beforeAll(async () => {
  t = await createTestDatabase();
});

const view = (who: string | null, visitor: string, path: string, entry = false, source: string | null = null, device = "mobile", country = "ET") =>
  t.as(who, `select public.record_page_view('${visitor}', '${path}', ${entry}, ${source ? `'${source}'` : "null"}, '${device}', '${country}')`);

describe("visit counter", () => {
  it("counts public pages, links them to stores and listings, and ignores private pages", async () => {
    const [{ slug: storeSlug }] = await t.admin<{ slug: string }>(`select slug from public.stores where id = '${STORE.phones}'`);
    const [{ slug: listingSlug }] = await t.admin<{ slug: string }>(`select slug from public.listings where id = '${LISTING.phone}'`);
    await view(null, V1, "/?utm=x", true, "google");
    await view(null, V1, `/store/${storeSlug}/${listingSlug}`);
    await view(null, V2, `/store/${storeSlug}`, true, "telegram", "desktop", "US");
    await view(U.buyer, V2, "/cart");
    await view(null, V1, "/account");          // private: not counted
    await view(null, V1, "/admin/users");      // private: not counted
    await view(null, "not-a-code", "/");       // bad visitor code: ignored
    const rows = await t.admin<{ kind: string; store_id: string | null; listing_id: string | null; path: string }>(`select kind, store_id, listing_id, path from public.page_views order by id`);
    expect(rows.map((r) => r.kind)).toEqual(["home", "listing", "store", "cart"]);
    expect(rows[0].path).toBe("/");
    expect(rows[1]).toMatchObject({ store_id: STORE.phones, listing_id: LISTING.phone });
    // Nobody can read raw visits directly
    await expect(t.as(U.admin, `select * from public.page_views`)).rejects.toThrow(/permission denied/);
  });
});

describe("reports", () => {
  it("admin sees money, traffic, funnel and comparisons", async () => {
    await t.paidOrder(U.buyer, [[LISTING.phone, 1]]);
    const [{ r }] = await t.as<{ r: Report }>(U.admin, `select public.admin_analytics('${today()}'::date - 6, '${today()}'::date) as r`);
    expect(r.money).toBe(true);
    expect(r.kpis.orders).toBe(1);
    expect(Number(r.kpis.gmv)).toBeGreaterThan(0);
    expect(r.kpis.visitors).toBe(2);
    expect(r.kpis.page_views).toBe(4);
    expect(r.previous.orders).toBe(0);
    expect(r.series).toHaveLength(7);
    expect((r as unknown as { previous_series: unknown[] }).previous_series).toHaveLength(7);
    expect(r.series.at(-1)).toMatchObject({ orders: 1, visitors: 2 });
    expect(r.traffic.sources.map((s) => s.name).sort()).toEqual(["google", "telegram"]);
    expect(r.traffic.funnel.map((s) => s.count)).toEqual([2, 1, 1, 0, 1]);
    expect(r.traffic.hours).toHaveLength(24);
    expect((r.sales.departments as { name: string }[])[0].name).toBe("physical");
    expect(r.marketplace).toHaveProperty("delivery");
    expect(r.live).toBe(2);
  });

  it("moderators get counts but no money", async () => {
    const [{ r }] = await t.as<{ r: Report }>(U.moderator, `select public.admin_analytics('${today()}'::date - 6, '${today()}'::date) as r`);
    expect(r.money).toBe(false);
    expect(r.kpis.orders).toBe(1);
    expect(r.kpis).not.toHaveProperty("gmv");
    expect(r.kpis).not.toHaveProperty("commission");
    expect(r.series[0]).not.toHaveProperty("gmv");
    expect((r.sales.departments as object[])[0]).not.toHaveProperty("gmv");
    expect((r.marketplace as { promotions: { revenue: unknown } }).promotions.revenue).toBeNull();
  });

  it("buyers can't see any report; ranges are checked", async () => {
    await expect(t.as(U.buyer, `select public.admin_analytics(current_date - 6, current_date)`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.buyer, `select public.seller_analytics(current_date - 6, current_date)`)).rejects.toThrow(/STORE_NOT_FOUND/);
    await expect(t.as(U.buyer, `select public.live_visitors()`)).rejects.toThrow(/NOT_ALLOWED/);
    await expect(t.as(U.admin, `select public.admin_analytics(current_date, current_date - 1)`)).rejects.toThrow(/INVALID_RANGE/);
    await expect(t.as(U.admin, `select public.admin_analytics(current_date - 900, current_date)`)).rejects.toThrow(/INVALID_RANGE/);
  });

  it("a seller sees only their own store", async () => {
    const [{ r }] = await t.as<{ r: Report }>(U.seller, `select public.seller_analytics('${today()}'::date - 29, '${today()}'::date) as r`);
    expect(r.kpis.orders).toBe(1);
    expect(r.kpis.visitors).toBe(2); // both visitors opened this store's pages
    expect(r.sales.stores).toBeNull(); // no other stores
    const phone = r.listings!.find((l) => l.id === LISTING.phone)!;
    expect(phone).toMatchObject({ views: 1, orders: 1 });
    const [{ r: other }] = await t.as<{ r: Report }>(U.other, `select public.seller_analytics('${today()}'::date - 29, '${today()}'::date) as r`);
    expect(other.kpis.orders).toBe(0);
    expect(other.kpis.visitors).toBe(0);
    const [{ l }] = await t.as<{ l: { visitors: number } }>(U.seller, `select public.live_visitors() as l`);
    expect(l.visitors).toBe(2);
  });

  it("long ranges are grouped by week", async () => {
    const [{ r }] = await t.as<{ r: { range: { step: string }; series: unknown[] } }>(U.admin, `select public.admin_analytics(current_date - 364, current_date) as r`);
    expect(r.range.step).toBe("week");
    expect(r.series.length).toBe(53);
  });
});
