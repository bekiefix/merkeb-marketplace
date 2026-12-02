// GOOGLE SIGN-IN through our own website
import { describe, expect, it } from "vitest";
import {
  buildGoogleAuthUrl,
  googleFlowCookie,
  randomToken,
  readGoogleFlow,
  sha256Hex,
  stateMatches,
} from "../app/lib/google-auth";

const req = (cookie?: string, url = "https://marzeneb.test/auth/google") =>
  new Request(url, { headers: cookie ? { Cookie: cookie } : {} });

describe("Google address", () => {
  it("sends Google back to OUR site, asks only for basic info, and hides the raw nonce", async () => {
    const hashed = await sha256Hex("my-nonce");
    const url = new URL(buildGoogleAuthUrl({ clientId: "123.apps.googleusercontent.com", origin: "https://marzeneb.test", state: "s".repeat(43), hashedNonce: hashed }));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("redirect_uri")).toBe("https://marzeneb.test/auth/callback");
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("nonce")).toBe(hashed);
    expect(url.toString()).not.toContain("my-nonce");
  });

  it("hashes the nonce the way Supabase checks it (SHA-256 hex)", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("the 10-minute private cookie", () => {
  it("is private, short-lived, only for /auth, and secure on https", () => {
    const c = googleFlowCookie({ state: randomToken(), nonce: randomToken(), next: "/orders" }, req());
    expect(c).toContain("HttpOnly");
    expect(c).toContain("Max-Age=600");
    expect(c).toContain("Path=/auth");
    expect(c).toContain("SameSite=Lax");
    expect(c).toContain("Secure");
  });

  it("reads back what was saved", () => {
    const flow = { state: randomToken(), nonce: randomToken(), next: "/orders?x=1" };
    const set = googleFlowCookie(flow, req());
    const value = set.split(";")[0];
    expect(readGoogleFlow(req(`other=1; ${value}`))).toEqual(flow);
  });

  it("rejects missing or broken cookies", () => {
    expect(readGoogleFlow(req())).toBeNull();
    expect(readGoogleFlow(req("marzeneb_google=short.x.%2F"))).toBeNull();
    expect(readGoogleFlow(req("marzeneb_google=<script>.alert(1).x"))).toBeNull();
  });

  it("random values are new every time", () => {
    const all = new Set(Array.from({ length: 100 }, () => randomToken()));
    expect(all.size).toBe(100);
    for (const v of all) expect(v).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("state check (stops forged sign-in links)", () => {
  it("only accepts exactly the same value", () => {
    const s = randomToken();
    expect(stateMatches(s, s)).toBe(true);
    expect(stateMatches(s, null)).toBe(false);
    expect(stateMatches(s, "")).toBe(false);
    expect(stateMatches(s, s.slice(0, -1) + (s.endsWith("A") ? "B" : "A"))).toBe(false);
    expect(stateMatches(s, s + "x")).toBe(false);
  });
});
