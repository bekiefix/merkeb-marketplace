// FORM RULES checked on the server (people can bypass the page and send anything).
import { describe, expect, it } from "vitest";
import { couponState, readCouponForm, type CouponRow } from "../app/modules/shop/coupon-form";
import { readCheckoutForm } from "../app/modules/shop/orders.server";
import { readTicketForm } from "../app/modules/support/support.server";
import { parseSpecifications, readListingForm, specificationsToText } from "../app/modules/catalog/listing-form";

const form = (data: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(data)) f.set(k, v);
  return f;
};

describe("discount code form (sellers)", () => {
  it("accepts a normal percentage code and makes it uppercase", () => {
    const { record, errors } = readCouponForm(form({ code: "save10", kind: "percent", amount: "10", perBuyer: "1" }));
    expect(errors).toEqual({});
    expect(record.code).toBe("SAVE10");
    expect(record.percent_off).toBe(10);
    expect(record.amount_off_minor).toBeNull();
  });

  it("refuses percentages above 90 or below 1", () => {
    for (const amount of ["0", "91", "100", "-5", "10.5", "abc"]) {
      expect(readCouponForm(form({ code: "SAVE10", kind: "percent", amount })).errors.amount, amount).toBeDefined();
    }
  });

  it("fixed discounts are whole santim and at least 1 birr", () => {
    expect(readCouponForm(form({ code: "MINUS50", kind: "fixed", amount: "50.25" })).record.amount_off_minor).toBe(5025);
    expect(readCouponForm(form({ code: "MINUS0", kind: "fixed", amount: "0.99" })).errors.amount).toBeDefined();
  });

  it("refuses strange codes and past end dates", () => {
    expect(readCouponForm(form({ code: "AB", kind: "percent", amount: "5" })).errors.code).toBeDefined();
    expect(readCouponForm(form({ code: "SAVE 10", kind: "percent", amount: "5" })).errors.code).toBeDefined();
    expect(readCouponForm(form({ code: "SAVE10", kind: "percent", amount: "5", endsOn: "2020-01-01" })).errors.endsOn).toBeDefined();
  });

  it("limits uses per buyer to 1–10", () => {
    expect(readCouponForm(form({ code: "SAVE10", kind: "percent", amount: "5", perBuyer: "11" })).errors.perBuyer).toBeDefined();
    expect(readCouponForm(form({ code: "SAVE10", kind: "percent", amount: "5", perBuyer: "0" })).errors.perBuyer).toBeDefined();
  });

  it("shows the right state", () => {
    const base: CouponRow = {
      id: "1", code: "SAVE10", kind: "percent", percent_off: 10, amount_off_minor: null, min_subtotal_minor: 0,
      starts_at: "2026-01-01T00:00:00Z", ends_at: null, max_uses: 5, max_uses_per_buyer: 1, times_used: 0,
      is_active: true, created_at: "2026-01-01T00:00:00Z",
    };
    const now = Date.parse("2026-06-01T00:00:00Z");
    expect(couponState(base, now).label).toBe("Active");
    expect(couponState({ ...base, is_active: false }, now).label).toBe("Off");
    expect(couponState({ ...base, times_used: 5 }, now).label).toBe("Used up");
    expect(couponState({ ...base, ends_at: "2026-05-01T00:00:00Z" }, now).label).toBe("Expired");
    expect(couponState({ ...base, starts_at: "2026-07-01T00:00:00Z" }, now).label).toBe("Scheduled");
  });
});

describe("checkout form", () => {
  const good = { name: "Test Buyer", phone: "0911234567", city: "Addis Ababa", address: "Bole, near Edna Mall" };

  it("accepts a correct form and fixes the phone format", () => {
    const { values, errors } = readCheckoutForm(form(good), true);
    expect(errors).toEqual({});
    expect(values.phone).toBe("+251911234567");
  });

  it("needs an address only when something is shipped", () => {
    expect(readCheckoutForm(form({ ...good, city: "", address: "" }), true).errors.address).toBeDefined();
    expect(readCheckoutForm(form({ ...good, city: "", address: "" }), false).errors).toEqual({});
  });

  it("refuses too-long text sent by editing the page", () => {
    const { errors } = readCheckoutForm(form({ ...good, address: "x".repeat(201), note: "y".repeat(301) }), true);
    expect(errors.address).toBeDefined();
    expect(errors.note).toBeDefined();
  });

  it("does not take prices or totals from the form", () => {
    const { values } = readCheckoutForm(form({ ...good, total: "1", price: "1" }), true);
    expect(Object.keys(values).sort()).toEqual(["address", "city", "name", "note", "phone"]);
  });
});

describe("support ticket form", () => {
  it("checks topic, title and description", () => {
    const { errors } = readTicketForm(form({ category: "hacking", subject: "hi", body: "short" }));
    expect(Object.keys(errors).sort()).toEqual(["body", "category", "subject"]);
  });
  it("drops an order id that isn't an id", () => {
    const { values, errors } = readTicketForm(
      form({ category: "order", subject: "Late delivery", body: "My order is 5 days late.", orderId: "1 OR 1=1" }),
    );
    expect(errors).toEqual({});
    expect(values.orderId).toBe("");
  });
});

describe("listing form: specifications and location (migration 0047)", () => {
  const base = { title: "Phone Y 64 GB", categoryId: "3", price: "800", stock: "2", condition: "used" };

  it("reads one detail per line and skips empty lines", () => {
    const { values, errors } = readListingForm(form({ ...base, specifications: "Storage: 64 GB\n\n Colour : Black ", city: "  Adama " }), "physical");
    expect(errors).toEqual({});
    expect(values.specifications).toEqual([{ name: "Storage", value: "64 GB" }, { name: "Colour", value: "Black" }]);
    expect(values.city).toBe("Adama");
    expect(specificationsToText(values.specifications)).toBe("Storage: 64 GB\nColour: Black");
  });

  it("keeps the value after the first colon (times, ratios)", () => {
    expect(parseSpecifications("Opening hours: 8:30–17:00").specs).toEqual([{ name: "Opening hours", value: "8:30–17:00" }]);
  });

  it("refuses lines without a name or value, too long text and more than 20 details", () => {
    expect(parseSpecifications("just text").error).toBeTruthy();
    expect(parseSpecifications(": value").error).toBeTruthy();
    expect(parseSpecifications(`Name: ${"x".repeat(121)}`).error).toBeTruthy();
    expect(parseSpecifications(Array.from({ length: 21 }, (_, i) => `n${i}: v`).join("\n")).error).toBeTruthy();
    expect(readListingForm(form({ ...base, city: "A" }), "physical").errors.city).toBeTruthy();
  });

  it("an empty city means the store's city; digital products never take either", () => {
    expect(readListingForm(form({ ...base, city: " " }), "physical").values.city).toBeNull();
    const digital = readListingForm(form({ title: "Guide", categoryId: "9", price: "100", specifications: "Pages: 100", city: "Adama" }), "digital");
    expect(digital.errors).toEqual({});
    expect(digital.values.specifications).toEqual([]);
    expect(digital.values.city).toBeNull();
  });
});
