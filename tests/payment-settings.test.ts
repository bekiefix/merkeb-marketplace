// PAYMENT SETTINGS — fee maths matches the database, admin form input is checked.
import { describe, expect, it } from "vitest";
import {
  bpsToPercentText,
  methodName,
  parseBirr,
  parsePercent,
  percentOf,
  REFERENCE_PATTERN,
  serviceFeeMinor,
  type PaymentSettings,
} from "../app/modules/payments/settings";
import { directPaymentErrorKey, readAccountForm, readSettingsForm } from "../app/modules/payments/settings.server";
import { isMessageKey } from "../app/i18n/translate";

const platform: PaymentSettings = { mode: "platform", commissionBps: 500, serviceFeeBps: 200, serviceFeeFixedMinor: 1000, testPayments: false, gateway: "chapa" };

describe("fees", () => {
  it("uses the same whole-santim rounding as the database", () => {
    expect(percentOf(50000, 200)).toBe(1000); // 2% of 500 birr
    expect(percentOf(333, 250)).toBe(8); // 8.325 → 8
    expect(percentOf(340, 250)).toBe(9); // 8.5 → 9 (half rounds up)
  });

  it("adds percent + fixed service fee only when buyers pay through Marzeneb", () => {
    expect(serviceFeeMinor(50000, platform)).toBe(2000);
    expect(serviceFeeMinor(50000, { ...platform, mode: "direct" })).toBe(0);
    expect(serviceFeeMinor(50000, { ...platform, serviceFeeBps: 0, serviceFeeFixedMinor: 0 })).toBe(0);
  });
});

describe("admin form", () => {
  it("reads percentages and birr safely", () => {
    expect(parsePercent("2.5", 2000)).toBe(250);
    expect(parsePercent("2,5", 2000)).toBe(250);
    expect(parsePercent("0", 2000)).toBe(0);
    expect(parsePercent("30", 3000)).toBe(3000);
    expect(parsePercent("30.01", 3000)).toBeNull();
    expect(parsePercent("-1", 3000)).toBeNull();
    expect(parsePercent("1e2", 3000)).toBeNull();
    expect(parseBirr("10", 100000)).toBe(1000);
    expect(parseBirr("10.5", 100000)).toBe(1050);
    expect(parseBirr("1000.01", 100000)).toBeNull();
    expect(bpsToPercentText(250)).toBe("2.5");
    expect(bpsToPercentText(1000)).toBe("10");
  });

  it("needs a mode and a reason", () => {
    const f = new FormData();
    f.set("commission", "abc");
    const { errors } = readSettingsForm(f);
    expect(Object.keys(errors).sort()).toEqual(["commission", "mode", "reason"]);
    const ok = new FormData();
    ok.set("mode", "direct");
    ok.set("commission", "5");
    ok.set("feePercent", "2");
    ok.set("feeFixed", "10");
    ok.set("reason", "Launch month: free");
    const r = readSettingsForm(ok);
    expect(r.errors).toEqual({});
    expect(r.values).toMatchObject({ mode: "direct", commissionBps: 500, serviceFeeBps: 200, serviceFeeFixedMinor: 1000 });
  });
});

describe("payment accounts and references", () => {
  it("checks the seller's account form", () => {
    const f = new FormData();
    f.set("method", "other");
    f.set("accountNumber", "12a");
    expect(Object.keys(readAccountForm(f).errors).sort()).toEqual(["accountName", "accountNumber", "providerName"]);
    const ok = new FormData();
    ok.set("method", "telebirr");
    ok.set("accountName", "Selam Tesfaye");
    ok.set("accountNumber", "0911 223  344");
    const r = readAccountForm(ok);
    expect(r.errors).toEqual({});
    expect(r.values.accountNumber).toBe("0911 223 344");
  });

  it("accepts real-looking transaction numbers only", () => {
    expect(REFERENCE_PATTERN.test("CLK8H2XYZ9")).toBe(true);
    expect(REFERENCE_PATTERN.test("FT26123ABCD/001")).toBe(true);
    expect(REFERENCE_PATTERN.test("<script>")).toBe(false);
    expect(REFERENCE_PATTERN.test("ab")).toBe(false);
  });

  it("shows bank names and the seller's own name for 'other'", () => {
    expect(methodName("cbe")).toBe("Commercial Bank of Ethiopia (CBE)");
    expect(methodName("other", "Zemen Bank")).toBe("Zemen Bank");
  });

  it("errors for the buyer are translatable phrases", () => {
    for (const code of ["INVALID_REFERENCE", "INVALID_METHOD", "PAYMENT_ALREADY_HANDLED", "???"]) {
      expect(isMessageKey(directPaymentErrorKey(code)), code).toBe(true);
    }
  });
});

describe("live site", () => {
  it("'pay through Marzeneb' needs a gateway (or a test database)", async () => {
    const { canUsePlatformMode } = await import("../app/modules/payments/settings");
    expect(canUsePlatformMode({ ...platform, gateway: null, testPayments: false })).toBe(false);
    expect(canUsePlatformMode({ ...platform, gateway: null, testPayments: true })).toBe(true);
    expect(canUsePlatformMode(platform)).toBe(true);
  });
});
