import { describe, expect, it } from "vitest";
import { affiliateLink, cleanAffiliateVisit, commissionFor, parseCommission, rateLabel } from "../app/modules/affiliates/affiliates";
import { areaOf, NAV } from "../app/modules/dashboard/nav";

describe("affiliate rules", () => {
  it("calculates commission like the database", () => {
    expect(commissionFor("percent", 1000, 200000, 2)).toBe(20000); // 10% of 2,000 birr
    expect(commissionFor("percent", 750, 333, 1)).toBe(25); // rounded
    expect(commissionFor("fixed", 5000, 100000, 3)).toBe(15000);
    expect(commissionFor("fixed", 90000, 100000, 2)).toBe(100000); // never more than the item total
  });

  it("reads the seller's commission form", () => {
    expect(parseCommission("percent", "10")).toEqual({ kind: "percent", amount: 1000 });
    expect(parseCommission("percent", "7.5")).toEqual({ kind: "percent", amount: 750 });
    expect(parseCommission("fixed", "1,250")).toEqual({ kind: "fixed", amount: 125000 });
    expect(parseCommission("percent", "95")).toBeNull();
    expect(parseCommission("fixed", "-3")).toBeNull();
    expect(parseCommission("other", "3")).toBeNull();
  });

  it("labels rates", () => {
    expect(rateLabel("percent", 1000)).toBe("10%");
    expect(rateLabel("percent", 750)).toBe("7.5%");
    expect(rateLabel("fixed", 5000)).toBe("50 ETB / item");
  });

  it("checks what the browser remembered", () => {
    const now = Date.UTC(2026, 0, 10);
    expect(cleanAffiliateVisit({ h: "Hana_Tok", v: "not-a-uuid", at: now - 1000 }, now)).toEqual({ h: "hana_tok", v: null, at: now - 1000 });
    expect(cleanAffiliateVisit({ h: "<script>", at: now }, now)).toBeNull();
    expect(cleanAffiliateVisit({ h: "hana", at: now - 40 * 86400000 }, now)).toBeNull();
    expect(cleanAffiliateVisit({ h: "hana", at: now + 3600000 }, now)).toBeNull();
    expect(cleanAffiliateVisit("x", now)).toBeNull();
  });

  it("makes share links", () => {
    expect(affiliateLink("https://m.example", "hana")).toBe("https://m.example/a/hana");
    expect(affiliateLink("https://m.example", "hana", "/listing/phone-x")).toBe("https://m.example/listing/phone-x?aff=hana");
    expect(affiliateLink("https://m.example", "hana", "/watch/1?listing=2")).toBe("https://m.example/watch/1?listing=2&aff=hana");
  });

  it("has its own dashboard area", () => {
    expect(areaOf("/affiliate")).toBe("affiliate");
    expect(areaOf("/affiliate/videos")).toBe("affiliate");
    expect(areaOf("/affiliates-info")).toBe("account");
    expect(NAV.affiliate[0].items.filter((i) => i.tab).length).toBeLessThanOrEqual(4);
  });
});
