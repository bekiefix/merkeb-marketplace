// MONEY RULES — money is always a whole number of santim (1 birr = 100 santim).
import { describe, expect, it } from "vitest";
import { discountPercent, formatMoney } from "../app/lib/money";
import { minorToInput, parseMoneyToMinor } from "../app/modules/catalog/listing-form";

describe("parseMoneyToMinor (what sellers and buyers type)", () => {
  it("turns birr text into santim without decimal maths", () => {
    expect(parseMoneyToMinor("1899.50")).toBe(189950);
    expect(parseMoneyToMinor("1,899.5")).toBe(189950);
    expect(parseMoneyToMinor(" 12 500 ")).toBe(1250000);
    expect(parseMoneyToMinor("0.01")).toBe(1);
    expect(parseMoneyToMinor("0.1")).toBe(10);
    expect(parseMoneyToMinor("19.99")).toBe(1999); // 19.99 * 100 = 1998.9999… with decimals
  });

  it("refuses anything that isn't a plain amount", () => {
    for (const bad of ["", "abc", "-5", "1.999", "1e5", "12.", ".5", "1.2.3", "0x10", "Infinity", "NaN", "１２"]) {
      expect(parseMoneyToMinor(bad), bad).toBeUndefined();
    }
  });

  it("refuses absurd amounts (over 100 million birr)", () => {
    expect(parseMoneyToMinor("100000000")).toBe(10_000_000_000);
    expect(parseMoneyToMinor("100000000.01")).toBeUndefined();
    expect(parseMoneyToMinor("9999999999")).toBeUndefined();
  });

  it("always gives back a whole number", () => {
    for (const text of ["0.07", "1.10", "123456789.99", "5"]) {
      const minor = parseMoneyToMinor(text);
      if (minor !== undefined) expect(Number.isInteger(minor)).toBe(true);
    }
  });

  it("round-trips with minorToInput", () => {
    for (const minor of [0, 1, 10, 99, 100, 189950, 10_000_000_000]) {
      expect(parseMoneyToMinor(minorToInput(minor))).toBe(minor);
    }
    expect(minorToInput(null)).toBe("");
  });
});

describe("formatMoney", () => {
  // The browser puts a special "non-breaking" space after "ETB"; we compare with a normal space.
  const show = (amountMinor: number) => formatMoney({ amountMinor, currency: "ETB" }).replace(/\s/g, " ");
  it("shows birr with two decimals", () => {
    expect(show(125050)).toBe("ETB 1,250.50");
    expect(show(5)).toBe("ETB 0.05");
  });

  it("refuses decimal amounts (a sign of a money bug)", () => {
    expect(() => formatMoney({ amountMinor: 10.5, currency: "ETB" })).toThrow();
  });
});

describe("discountPercent", () => {
  const etb = (amountMinor: number) => ({ amountMinor, currency: "ETB" as const });
  it("rounds down, never up", () => {
    expect(discountPercent(etb(30000), etb(20000))).toBe(33);
    expect(discountPercent(etb(10000), etb(1))).toBe(99);
  });
  it("is 0 when there is no real discount", () => {
    expect(discountPercent(etb(10000), etb(10000))).toBe(0);
    expect(discountPercent(etb(10000), etb(12000))).toBe(0);
    expect(discountPercent(etb(0), etb(0))).toBe(0);
  });
});
