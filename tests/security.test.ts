// SAFETY RULES for things people type or links we follow.
import { describe, expect, it } from "vitest";
import { readSignInForm, readSignUpForm, safeRedirectPath, validatePassword } from "../app/modules/auth/validation";
import { safeLink } from "../app/modules/notifications/notifications.server";
import { normalizePhone } from "../app/modules/auth/profile";
import { slugify } from "../app/modules/catalog/store-form";

// Addresses attackers use to send people to another website after login
const EVIL = [
  "//evil.com",
  "/\\evil.com",
  "\\\\evil.com",
  "/\t/evil.com",
  "/\n/evil.com",
  "/\r/evil.com",
  "https://evil.com",
  "http:/evil.com",
  "javascript:alert(1)",
  " /orders",
  "evil.com",
  "",
];

describe("safeRedirectPath (where to go after signing in)", () => {
  it("allows pages on Marzeneb", () => {
    expect(safeRedirectPath("/orders")).toBe("/orders");
    expect(safeRedirectPath("/orders/123?payment=paid#top")).toBe("/orders/123?payment=paid#top");
  });
  it.each(EVIL)("blocks %j", (bad) => {
    expect(safeRedirectPath(bad)).toBe("/account");
  });
  it("blocks non-text values", () => {
    expect(safeRedirectPath(null)).toBe("/account");
  });
});

describe("safeLink (links inside notifications)", () => {
  it("allows Marzeneb pages", () => {
    expect(safeLink("/orders/abc")).toBe("/orders/abc");
  });
  it.each(EVIL)("blocks %j", (bad) => {
    expect(safeLink(bad)).toBeNull();
  });
});

describe("passwords", () => {
  it("needs 10+ characters with upper, lower and a number", () => {
    expect(validatePassword("Short1")).toBe("err.password_short");
    expect(validatePassword("alllowercase1")).toBe("err.password_mix");
    expect(validatePassword("NoNumbersHere")).toBe("err.password_mix");
    expect(validatePassword("Marzeneb2026ok")).toBeUndefined();
  });
  it("refuses more than 72 characters (bcrypt limit)", () => {
    expect(validatePassword("Aa1" + "x".repeat(70))).toBe("err.password_long");
  });
});

describe("sign-up and sign-in forms", () => {
  const form = (data: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(data)) f.set(k, v);
    return f;
  };

  it("accepts a correct sign-up and cleans the email", () => {
    const { values, errors } = readSignUpForm(
      form({ displayName: "Abebe", email: "  Abebe@Example.COM ", password: "Marzeneb2026ok", language: "am", adult: "yes" }),
    );
    expect(errors).toEqual({});
    expect(values.email).toBe("abebe@example.com");
  });

  it("requires the 18+ box and a known language", () => {
    const { errors } = readSignUpForm(form({ displayName: "Abebe", email: "a@b.co", password: "Marzeneb2026ok", language: "xx" }));
    expect(errors.adult).toBe("err.adult");
    expect(errors.language).toBe("err.language");
  });

  it("checks sign-in fields", () => {
    expect(readSignInForm(form({ email: "nope", password: "" })).errors).toEqual({
      email: "err.email_invalid",
      password: "err.password_required",
    });
  });
});

describe("Ethiopian phone numbers", () => {
  it("turns local numbers into +251 format", () => {
    expect(normalizePhone("0911 23 45 67")).toBe("+251911234567");
    expect(normalizePhone("251711234567")).toBe("+251711234567");
    expect(normalizePhone("+251-911-234-567")).toBe("+251911234567");
  });
  it("empty is allowed (null), nonsense is refused (undefined)", () => {
    expect(normalizePhone("   ")).toBeNull();
    expect(normalizePhone("12345")).toBeUndefined();
    expect(normalizePhone("+0911234567")).toBeUndefined();
    expect(normalizePhone("0911<script>")).toBeUndefined();
  });
});

describe("web addresses made from names", () => {
  it("only uses safe characters", () => {
    expect(slugify("Abebe's Phones & Café!")).toBe("abebes-phones-cafe");
    expect(slugify("../../etc/passwd")).toBe("etc-passwd");
    expect(slugify("<script>alert(1)</script>")).toBe("script-alert-1-script");
    expect(slugify("x".repeat(100)).length).toBeLessThanOrEqual(60);
  });
});
