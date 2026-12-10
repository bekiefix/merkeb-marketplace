// SECURITY HEADERS and SIGN-IN SPEED LIMIT
import { describe, expect, it } from "vitest";
import { addBaseSecurityHeaders, buildContentSecurityPolicy, createNonce, originOf } from "../app/lib/security-headers";
import { authLimitKeys, tooManyAttempts, type Limiter } from "../app/lib/rate-limit";

const SUPABASE = "https://abcdefgh.supabase.co";
const rules = (csp: string) => Object.fromEntries(csp.split("; ").map((r) => [r.split(" ")[0], r.split(" ").slice(1)]));

describe("Content-Security-Policy", () => {
  const csp = rules(buildContentSecurityPolicy({ nonce: "abc123", supabaseUrl: `${SUPABASE}/rest/v1` }));

  it("only runs our own scripts — never inline code without the page's nonce, never eval", () => {
    expect(csp["script-src"]).toEqual(["'self'", "'nonce-abc123'"]);
    expect(csp["script-src"]).not.toContain("'unsafe-inline'");
    expect(csp["script-src"]).not.toContain("'unsafe-eval'");
  });

  it("no other website may put Marzeneb in a frame (clickjacking)", () => {
    expect(csp["frame-ancestors"]).toEqual(["'none'"]);
  });

  it("only talks to Marzeneb and our own Supabase project", () => {
    expect(csp["connect-src"]).toEqual(["'self'", SUPABASE]);
    expect(csp["img-src"]).toContain(SUPABASE);
    expect(csp["default-src"]).toEqual(["'self'"]);
    expect(csp["object-src"]).toEqual(["'none'"]);
    expect(csp["base-uri"]).toEqual(["'self'"]);
  });

  it("never allows everything (*)", () => {
    expect(Object.values(csp).flat()).not.toContain("*");
  });

  it("ignores a broken or unsafe Supabase address", () => {
    for (const bad of [undefined, "", "not a url", "javascript:alert(1)", "https://x.co'; script-src *"]) {
      const c = buildContentSecurityPolicy({ nonce: "n", supabaseUrl: bad });
      expect(rules(c)["script-src"]).toEqual(["'self'", "'nonce-n'"]);
      expect(rules(c)["connect-src"].every((v) => v === "'self'" || v.startsWith("https://"))).toBe(true);
    }
    expect(originOf("https://x.co/a?b")).toBe("https://x.co");
  });
});

describe("nonce", () => {
  it("is new and unguessable every time", () => {
    const seen = new Set(Array.from({ length: 200 }, createNonce));
    expect(seen.size).toBe(200);
    for (const n of seen) expect(n).toMatch(/^[A-Za-z0-9+/]{22}==$/); // 16 random bytes
  });
});

describe("base headers", () => {
  it("are set on every answer, with HSTS only on https", () => {
    const h = addBaseSecurityHeaders(new Headers(), { https: true });
    expect(h.get("X-Frame-Options")).toBe("DENY");
    expect(h.get("X-Content-Type-Options")).toBe("nosniff");
    expect(h.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(h.get("Permissions-Policy")).toContain("camera=()");
    expect(h.get("Strict-Transport-Security")).toContain("max-age=31536000");
    expect(addBaseSecurityHeaders(new Headers(), { https: false }).get("Strict-Transport-Security")).toBeNull();
  });
});

describe("sign-in speed limit", () => {
  // A pretend Cloudflare limiter: 10 tries per key
  const fakeLimiter = (): Limiter => {
    const counts = new Map<string, number>();
    return {
      async limit({ key }) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return { success: counts.get(key)! <= 10 };
      },
    };
  };
  const request = (ip: string) => new Request("https://marzeneb.test/login", { method: "POST", headers: { "CF-Connecting-IP": ip } });

  it("blocks the 11th try from the same address", async () => {
    const limiter = fakeLimiter();
    const results = [];
    for (let i = 0; i < 11; i++) results.push(await tooManyAttempts(limiter, authLimitKeys(request("196.188.0.1"), "login")));
    expect(results.slice(0, 10).every((r) => r === false)).toBe(true);
    expect(results[10]).toBe(true);
  });

  it("also protects one account attacked from many addresses", async () => {
    const limiter = fakeLimiter();
    let blocked = false;
    for (let i = 0; i < 11; i++) {
      blocked = await tooManyAttempts(limiter, authLimitKeys(request(`10.0.0.${i}`), "login", "Victim@Example.com"));
    }
    expect(blocked).toBe(true);
  });

  it("counts sign-in and sign-up separately, and does nothing when not set up", async () => {
    expect(authLimitKeys(request("1.2.3.4"), "signup")).toEqual(["signup:ip:1.2.3.4"]);
    expect(authLimitKeys(request("1.2.3.4"), "login", "A@B.co")).toEqual(["login:ip:1.2.3.4", "login:email:a@b.co"]);
    expect(await tooManyAttempts(undefined, ["x"])).toBe(false);
  });

  it("limits password-reset emails per address and per email, apart from sign-in", () => {
    expect(authLimitKeys(request("1.2.3.4"), "reset", "A@B.co")).toEqual(["reset:ip:1.2.3.4", "reset:email:a@b.co"]);
  });

  it("a broken limiter never locks everyone out", async () => {
    const broken: Limiter = { limit: async () => Promise.reject(new Error("down")) };
    expect(await tooManyAttempts(broken, ["x"])).toBe(false);
  });
});

describe("Cloudflare settings", () => {
  it("wrangler.jsonc sets up the AUTH_LIMITER speed limit", async () => {
    const { readFileSync } = await import("node:fs");
    const config = readFileSync("wrangler.jsonc", "utf8");
    expect(config).toMatch(/"ratelimits"\s*:/);
    expect(config).toMatch(/"name"\s*:\s*"AUTH_LIMITER"/);
  });
});
