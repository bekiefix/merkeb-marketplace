// SEO: search log, keyword ideas, admin overview.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, U, type TestDb } from "./harness";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDatabase();
});

describe("search log", () => {
  it("visitors' searches are counted, normalised, and only as totals", async () => {
    await t.as(null, `select public.log_search('  Samsung   PHONE!', 3)`);
    await t.as(null, `select public.log_search('samsung phone', 0)`);
    await t.as(U.buyer, `select public.log_search('samsung phone', 2)`);
    await t.as(null, `select public.log_search('12345', 0)`); // numbers alone are ignored
    await t.as(null, `select public.log_search('a', 0)`);
    const rows = await t.admin<{ term: string; searches: number; zero_results: number; last_results: number }>(`select term, searches, zero_results, last_results from public.search_terms order by term`);
    expect(rows).toEqual([{ term: "samsung phone", searches: 3, zero_results: 1, last_results: 2 }]);
    // Nobody but staff can read or write the table directly
    await expect(t.as(U.buyer, `insert into public.search_terms (term) values ('spam')`)).rejects.toThrow();
    expect(await t.as(U.buyer, `select * from public.search_terms`)).toEqual([]);
    expect((await t.as(U.moderator, `select * from public.search_terms`)).length).toBe(1);
  });
});

describe("keyword ideas", () => {
  it("suggests what buyers search and words used in the same category", async () => {
    for (let i = 0; i < 4; i++) await t.as(null, `select public.log_search('iphone 13 pro', 1)`);
    const [cat] = await t.admin<{ id: number }>(`select category_id as id from public.listings where status = 'active' limit 1`);
    await t.admin(`update public.listings set title = 'Smartphone iPhone 12 unlocked' where category_id = ${cat.id} and status = 'active'`);
    const ideas = await t.as<{ keyword: string; source: string; searches: number }>(U.seller, `select * from public.seo_keyword_ideas(${cat.id}, 'iphone for sale')`);
    expect(ideas).toContainEqual({ keyword: "iphone 13 pro", source: "search", searches: 4 });
    await expect(t.as(null, `select * from public.seo_keyword_ideas(${cat.id}, 'x')`)).rejects.toThrow();
  });
});

describe("admin overview", () => {
  it("shows top and zero-result searches and weak listings to staff only", async () => {
    await t.as(null, `select public.log_search('habesha kemis', 0)`);
    const [{ o }] = await t.as<{ o: { top: { term: string }[]; zero: { term: string }[]; weak: unknown[]; counts: { terms: number } } }>(U.moderator, `select public.admin_seo_overview() as o`);
    expect(o.top[0].term).toBe("iphone 13 pro");
    expect(o.zero.map((z) => z.term)).toContain("habesha kemis");
    expect(Array.isArray(o.weak)).toBe(true);
    expect(o.counts.terms).toBe(3);
    await expect(t.as(U.seller, `select public.admin_seo_overview()`)).rejects.toThrow(/NOT_ALLOWED/);
  });
});
