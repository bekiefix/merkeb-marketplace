// COURIER DELIVERY — fee maths matches the database; forms are checked.
import { describe, expect, it } from "vitest";
import { averageRating, deliveryFeeMinor, isValidPoint, readPoint } from "../app/modules/delivery/delivery";
import { imageProblem, readCourierForm, readDeliverySettingsForm, readRatingForm } from "../app/modules/delivery/delivery.server";
import { buildContentSecurityPolicy } from "../app/lib/security-headers";

const s = { enabled: true, baseFeeMinor: 5000, perKmMinor: 1500, maxKm: 30 };

describe("delivery fee", () => {
  it("is base + per started km, at least 1 km (same as the database)", () => {
    expect(deliveryFeeMinor(0.3, s)).toBe(6500);
    expect(deliveryFeeMinor(1, s)).toBe(6500);
    expect(deliveryFeeMinor(4.2, s)).toBe(5000 + 5 * 1500);
    expect(deliveryFeeMinor(5, s)).toBe(5000 + 5 * 1500);
  });
  it("shows averages with one decimal", () => {
    expect(averageRating(7, 2)).toBe("3.5");
    expect(averageRating(0, 0)).toBeNull();
  });
});

describe("map pins", () => {
  it("only accepts points inside Ethiopia", () => {
    expect(isValidPoint(9.03, 38.75)).toBe(true);
    expect(isValidPoint(51.5, -0.12)).toBe(false);
    const f = new FormData();
    f.set("dropLat", "9.03");
    f.set("dropLng", "38.75");
    expect(readPoint(f, "drop")).toEqual({ lat: 9.03, lng: 38.75 });
    f.set("dropLat", "");
    expect(readPoint(f, "drop")).toBeNull();
    f.set("dropLat", "abc");
    expect(readPoint(f, "drop")).toBeNull();
  });
});

describe("forms", () => {
  it("courier application needs every field", () => {
    const { errors } = readCourierForm(new FormData());
    expect(Object.keys(errors).sort()).toEqual(["city", "fullName", "idNumber", "payoutMethod", "payoutName", "payoutNumber", "phone", "vehicle"]);
    const ok = new FormData();
    for (const [k, v] of Object.entries({ fullName: "Kebede Alemu", phone: "0911000111", city: "Addis Ababa", vehicle: "motorbike", idNumber: "ab123456", payoutMethod: "telebirr", payoutName: "Kebede Alemu", payoutNumber: "0911000111" })) ok.set(k, v);
    const r = readCourierForm(ok);
    expect(r.errors).toEqual({});
    expect(r.values.idNumber).toBe("AB123456");
    expect(r.values.phone).toMatch(/^\+251/);
  });

  it("photos must be small images", () => {
    expect(imageProblem(null, "a photo")).toMatch(/Add a photo/);
    expect(imageProblem(new File(["x"], "a.pdf", { type: "application/pdf" }), "a photo")).toMatch(/JPG/);
    expect(imageProblem(new File(["x"], "a.jpg", { type: "image/jpeg" }), "a photo")).toBeNull();
  });

  it("admin delivery settings", () => {
    const f = new FormData();
    f.set("enabled", "on");
    f.set("baseFee", "50");
    f.set("perKm", "15");
    f.set("maxKm", "30");
    f.set("reason", "Start in Addis");
    const r = readDeliverySettingsForm(f);
    expect(r.errors).toEqual({});
    expect(r.values).toMatchObject({ enabled: true, baseFeeMinor: 5000, perKmMinor: 1500, maxKm: 30 });
    f.set("maxKm", "0");
    expect(readDeliverySettingsForm(f).errors.maxKm).toBeTruthy();
  });

  it("ratings: 1–5 stars and a tip in birr", () => {
    const f = new FormData();
    f.set("stars", "5");
    f.set("tip", "50");
    expect(readRatingForm(f)).toMatchObject({ ok: true, stars: 5, tipMinor: 5000 });
    f.set("stars", "9");
    expect(readRatingForm(f).ok).toBe(false);
  });
});

describe("security headers for maps", () => {
  it("allow OpenStreetMap tiles and nothing else new", () => {
    const csp = buildContentSecurityPolicy({ nonce: "n", supabaseUrl: "https://x.supabase.co" });
    expect(csp).toContain("img-src 'self' data: blob: https://x.supabase.co https://tile.openstreetmap.org");
    expect(csp).toContain("connect-src 'self' https://x.supabase.co;");
  });
});
