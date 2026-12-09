import { describe, expect, it, vi } from "vitest";
vi.mock("cloudflare:workers", () => ({ env: { SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" } }));
import { feedCsv, feedPrice, marketplaceText, withFacebookTag } from "../app/modules/facebook/feed";

describe("Meta catalog feed", () => {
  const item = {
    id: "11111111-1111-1111-1111-111111111111", title: 'Galaxy A15 "128GB"', description: "Line one\nLine two", priceMinor: 1500000, currency: "ETB",
    inStock: true, condition: "new" as const, link: "https://marzeneb.com/store/abebe/galaxy", imageLink: "https://img.example/a.jpg", brand: "Abebe Phones", category: "Phones",
  };
  it("writes the columns Meta reads, with prices like '15000.00 ETB' and a Facebook tag on links", () => {
    const csv = feedCsv([item, { ...item, id: "2", imageLink: null }]);
    const [head, row, ...rest] = csv.trim().split("\n");
    expect(head).toBe("id,title,description,availability,condition,price,link,image_link,brand,product_type");
    expect(rest).toEqual([]); // the item without a photo is left out
    expect(row).toContain('"Galaxy A15 ""128GB"""');
    expect(row).toContain('"Line one Line two"');
    expect(row).toContain('"15000.00 ETB"');
    expect(row).toContain("utm_source=facebook&utm_medium=catalog");
    expect(feedPrice(5, "ETB")).toBe("0.05 ETB");
  });
  it("prepares Marketplace text with the Marzeneb link", () => {
    const t = marketplaceText({ title: "Phone", priceMinor: 120000, description: "Nice", link: "https://marzeneb.com/store/a/p", storeName: "Abebe" });
    expect(t.price).toBe("1,200");
    expect(t.description).toContain("https://marzeneb.com/store/a/p?utm_source=facebook&utm_medium=marketplace");
    expect(withFacebookTag("https://m.com/x?a=1", "share")).toBe("https://m.com/x?a=1&utm_source=facebook&utm_medium=share");
  });
});

describe("Facebook sign-in switch", () => {
  it("is on only when Supabase says Facebook is enabled", async () => {
    const { facebookLoginEnabled } = await import("../app/lib/facebook-auth.server");
    const fake = vi.fn(async () => Response.json({ external: { facebook: true, google: true } })) as unknown as typeof fetch;
    expect(await facebookLoginEnabled(fake)).toBe(true);
  });
});
