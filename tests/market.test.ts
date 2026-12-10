import { describe, expect, it } from "vitest";
import { approxText, DEFAULT_MARKET, flag, resolveMarket, type MarketInfo } from "../app/modules/market/market";

const global: MarketInfo = { mode: "global", openCountries: ["ET", "KE", "US"], liveGateways: ["stripe"], rates: { USD: 155, KES: 1.2 } };

describe("market rules", () => {
  it("local mode: only Ethiopia buys, no estimates, no prototype label", () => {
    expect(resolveMarket(DEFAULT_MARKET, "ET", false, [])).toMatchObject({ open: true, canBuy: true, prototype: false, currency: null });
    expect(resolveMarket(DEFAULT_MARKET, "KE", false, ["stripe"])).toMatchObject({ open: false, canBuy: false, prototype: false });
  });

  it("global without a ready live gateway: prototype, abroad can't buy, Ethiopia still can", () => {
    expect(resolveMarket(global, "KE", false, [])).toMatchObject({ open: true, canBuy: false, prototype: true });
    expect(resolveMarket(global, "ET", false, [])).toMatchObject({ canBuy: true, prototype: true });
  });

  it("global with a ready gateway: open countries buy, others are 'coming soon'", () => {
    expect(resolveMarket(global, "KE", false, ["stripe"])).toMatchObject({ canBuy: true, prototype: false, currency: "KES", rate: 1.2 });
    expect(resolveMarket(global, "US", false, ["stripe"])).toMatchObject({ canBuy: true, currency: "USD", rate: 155 });
    expect(resolveMarket(global, "FR", false, ["stripe"])).toMatchObject({ open: false, canBuy: false, currency: "USD" }); // no EUR rate → USD
    expect(resolveMarket(global, "bad", false, ["stripe"]).country).toBe("ET");
  });

  it("shows estimates", () => {
    expect(approxText(155000, { currency: "USD", rate: 155 })).toBe("≈ $10.00");
    expect(approxText(155000, { currency: null, rate: null })).toBeNull();
    expect(flag("ET")).toBe("🇪🇹");
  });
});
