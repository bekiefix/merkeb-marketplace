// PAYMENTS FOR THE PHONE APP — webhook signatures, the app's way back from the
// gateway, and the /api/mobile/pay endpoint. The database rules (amounts,
// settling once, who may pay) are tested in tests/db.
import { beforeEach, describe, expect, it, vi } from "vitest";

const settle = vi.fn();
const secrets: Record<string, string | undefined> = {};
vi.mock("cloudflare:workers", () => ({ env: { SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" } }));
vi.mock("../app/modules/payments/gateways.server", () => ({
  verifyAndSettle: (...args: unknown[]) => settle(...args),
  getWebhookSecret: (g: string) => secrets[g],
  getGatewayKeys: () => ({}),
  getServerSecret: () => null,
}));
const bearer = vi.fn();
vi.mock("../app/modules/auth/bearer.server", () => ({ userFromBearer: (r: Request) => bearer(r) }));
const startOnline = vi.fn();
const loadPay = vi.fn();
vi.mock("../app/modules/payments/online-checkout.server", async (orig) => ({
  ...(await orig<typeof import("../app/modules/payments/online-checkout.server")>()),
  startOnlineCheckout: (...a: unknown[]) => startOnline(...a),
  loadPayable: (...a: unknown[]) => loadPay(...a),
}));

import { sameHex, signForTest, verifyChapaSignature, verifyStripeSignature } from "../app/modules/payments/webhook-signature";
import { createGatewayCheckout, isAppScheme, returnUrl } from "../app/modules/payments/gateways";
import { action as chapaWebhook } from "../app/routes/webhooks.chapa";
import { action as stripeWebhook } from "../app/routes/webhooks.stripe";
import { loader as payReturn } from "../app/routes/pay.return";
import { action as mobilePay, loader as mobilePayInfo } from "../app/routes/api.mobile.pay";

const REF = "11111111-2222-3333-4444-555555555555";
const SECRET = "chapa-secret-hash-for-tests";
const WHSEC = "whsec_test_secret";
const call = <T extends (a: never) => unknown>(fn: T, request: Request, params: Record<string, string> = {}) =>
  fn({ request, params, context: {} } as never) as Promise<Response>;

beforeEach(() => {
  settle.mockReset().mockResolvedValue({ result: "paid", checkout: { done_path: `/orders/x?paid=1`, cancel_path: "/orders/x" } });
  secrets.chapa = undefined;
  secrets.stripe = undefined;
  bearer.mockReset();
  startOnline.mockReset();
  loadPay.mockReset();
});

describe("Chapa webhook signature", () => {
  const body = JSON.stringify({ tx_ref: REF, status: "success" });

  it("accepts the body signature or the secret signature", async () => {
    const h1 = new Headers({ "x-chapa-signature": await signForTest.hmacHex(SECRET, body) });
    const h2 = new Headers({ "chapa-signature": await signForTest.hmacHex(SECRET, SECRET) });
    expect(await verifyChapaSignature(body, h1, SECRET)).toBe(true);
    expect(await verifyChapaSignature(body, h2, SECRET)).toBe(true);
  });

  it("refuses a missing, wrong or changed signature", async () => {
    expect(await verifyChapaSignature(body, new Headers(), SECRET)).toBe(false);
    expect(await verifyChapaSignature(body, new Headers({ "x-chapa-signature": "00ff" }), SECRET)).toBe(false);
    const forged = new Headers({ "x-chapa-signature": await signForTest.hmacHex("guess", body) });
    expect(await verifyChapaSignature(body, forged, SECRET)).toBe(false);
    const signed = new Headers({ "x-chapa-signature": await signForTest.hmacHex(SECRET, body) });
    expect(await verifyChapaSignature(body.replace("success", "failed"), signed, SECRET)).toBe(false);
  });

  it("with the secret set, an invalid signature is refused and nothing is looked up", async () => {
    secrets.chapa = SECRET;
    const res = await call(chapaWebhook, new Request("https://m.test/webhooks/chapa", { method: "POST", body, headers: { "x-chapa-signature": "bad" } }));
    expect(res.status).toBe(401);
    expect(settle).not.toHaveBeenCalled();
  });

  it("a valid signature goes on to ask Chapa (verify) before settling", async () => {
    secrets.chapa = SECRET;
    const headers = { "x-chapa-signature": await signForTest.hmacHex(SECRET, body) };
    const res = await call(chapaWebhook, new Request("https://m.test/webhooks/chapa", { method: "POST", body, headers }));
    expect(res.status).toBe(200);
    expect(settle).toHaveBeenCalledWith(REF, "chapa", null);
  });

  it("a duplicate callback is passed on again; the database settles only once (tests/db)", async () => {
    secrets.chapa = SECRET;
    const headers = { "x-chapa-signature": await signForTest.hmacHex(SECRET, body) };
    for (let i = 0; i < 2; i++) {
      const res = await call(chapaWebhook, new Request("https://m.test/webhooks/chapa", { method: "POST", body, headers }));
      expect(res.status).toBe(200);
    }
    expect(settle).toHaveBeenCalledTimes(2);
  });

  it("references that aren't ours are ignored", async () => {
    const res = await call(chapaWebhook, new Request("https://m.test/webhooks/chapa", { method: "POST", body: JSON.stringify({ tx_ref: "x'; drop" }) }));
    expect(res.status).toBe(200);
    expect(settle).not.toHaveBeenCalled();
  });
});

describe("Stripe webhook signature", () => {
  const body = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_test_1", client_reference_id: REF } } });
  const now = 1_800_000_000;
  const header = async (secret: string, t: number) => `t=${t},v1=${await signForTest.hmacHex(secret, `${t}.${body}`)}`;

  it("accepts a fresh, correct signature", async () => {
    expect(await verifyStripeSignature(body, await header(WHSEC, now), WHSEC, now)).toBe(true);
  });

  it("refuses a wrong secret, an old message and a missing header", async () => {
    expect(await verifyStripeSignature(body, await header("whsec_other", now), WHSEC, now)).toBe(false);
    expect(await verifyStripeSignature(body, await header(WHSEC, now - 3600), WHSEC, now)).toBe(false);
    expect(await verifyStripeSignature(body, null, WHSEC, now)).toBe(false);
    expect(await verifyStripeSignature(body, "t=abc,v1=", WHSEC, now)).toBe(false);
  });

  it("the route refuses an unsigned event when the secret is set", async () => {
    secrets.stripe = WHSEC;
    const res = await call(stripeWebhook, new Request("https://m.test/webhooks/stripe", { method: "POST", body }));
    expect(res.status).toBe(401);
    expect(settle).not.toHaveBeenCalled();
  });

  it("the route passes a signed event on to verification", async () => {
    secrets.stripe = WHSEC;
    const t = Math.floor(Date.now() / 1000);
    const res = await call(stripeWebhook, new Request("https://m.test/webhooks/stripe", { method: "POST", body, headers: { "stripe-signature": await header(WHSEC, t) } }));
    expect(res.status).toBe(200);
    expect(settle).toHaveBeenCalledWith(REF, "stripe", "cs_test_1");
  });

  it("constant-time compare treats different lengths and empty values as different", () => {
    expect(sameHex("abcd", "ABCD")).toBe(true);
    expect(sameHex("abcd", "abc")).toBe(false);
    expect(sameHex("", "")).toBe(false);
  });
});

describe("back to the phone app after paying", () => {
  it("only the app's own link schemes are accepted", () => {
    expect(isAppScheme("marzeneb")).toBe(true);
    expect(isAppScheme("marzeneb-dev")).toBe(true);
    expect(isAppScheme("https")).toBe(false);
    expect(isAppScheme("evil")).toBe(false);
    expect(returnUrl("https://m.test", "chapa", REF, "marzeneb")).toBe(`https://m.test/pay/return/chapa?ref=${REF}&app=marzeneb`);
    expect(returnUrl("https://m.test", "chapa", REF, "javascript")).toBe(`https://m.test/pay/return/chapa?ref=${REF}`);
  });

  it("the gateway is told to come back with the app scheme", async () => {
    const calls: string[] = [];
    const f = (async (_url: string, init?: RequestInit) => {
      calls.push(String(init?.body));
      return new Response(JSON.stringify({ status: "success", data: { checkout_url: "https://checkout.chapa.co/x" } }));
    }) as unknown as typeof fetch;
    await createGatewayCheckout("chapa", { chapa: { secretKey: "CHASECK_TEST-x" } }, {
      checkoutId: REF, amountMinor: 100, currency: "ETB", mode: "test", title: "t", email: "a@b.et", firstName: "A", lastName: "B",
      origin: "https://m.test", cancelPath: "/orders/x", appScheme: "marzeneb-staging",
    }, f);
    expect(JSON.parse(calls[0]).return_url).toContain("&app=marzeneb-staging");
  });

  it("verifies first, then sends the buyer to the app (the app re-reads the order itself)", async () => {
    const res = await call(payReturn, new Request(`https://m.test/pay/return/chapa?ref=${REF}&app=marzeneb`), { gateway: "chapa" });
    expect(settle).toHaveBeenCalledWith(REF, "chapa", null);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("marzeneb://pay-done?result=paid");
  });

  it("a failed or unknown checkout is reported as failed to the app", async () => {
    settle.mockResolvedValue({ result: "failed", checkout: null });
    const res = await call(payReturn, new Request(`https://m.test/pay/return/chapa?ref=${REF}&app=marzeneb-dev`), { gateway: "chapa" });
    expect(res.headers.get("Location")).toBe("marzeneb-dev://pay-done?result=failed");
  });

  it("an unknown scheme is ignored and the website page is used", async () => {
    const res = await call(payReturn, new Request(`https://m.test/pay/return/chapa?ref=${REF}&app=evil`), { gateway: "chapa" }).catch((r: Response) => r);
    expect(res.headers.get("Location")).toBe("/orders/x?paid=1");
  });
});

describe("/api/mobile/pay", () => {
  const user = { id: "u1", email: "b@b.et" };

  it("refuses requests without a valid sign-in token", async () => {
    bearer.mockResolvedValue(null);
    const res = await call(mobilePay, new Request("https://m.test/api/mobile/pay", { method: "POST", body: "{}" }));
    expect(res.status).toBe(401);
    const info = await call(mobilePayInfo, new Request(`https://m.test/api/mobile/pay?kind=order&id=${REF}`));
    expect(info.status).toBe(401);
    expect(startOnline).not.toHaveBeenCalled();
  });

  it("never takes an amount from the app; starts the checkout with the user's own client", async () => {
    bearer.mockResolvedValue({ user, supabase: "client" });
    startOnline.mockResolvedValue({ ok: true, redirectUrl: "https://checkout.chapa.co/x" });
    const res = await call(mobilePay, new Request("https://m.test/api/mobile/pay", {
      method: "POST", body: JSON.stringify({ kind: "order", id: REF, gateway: "chapa", app: "marzeneb", amountMinor: 1 }),
    }));
    expect(await res.json()).toEqual({ redirectUrl: "https://checkout.chapa.co/x" });
    expect(startOnline).toHaveBeenCalledWith("client", user, "order", REF, "chapa", "https://m.test", "marzeneb");
  });

  it("drops an app scheme that isn't ours", async () => {
    bearer.mockResolvedValue({ user, supabase: "client" });
    startOnline.mockResolvedValue({ ok: false, error: "pay.err_closed", status: 400 });
    const res = await call(mobilePay, new Request("https://m.test/api/mobile/pay", {
      method: "POST", body: JSON.stringify({ kind: "order", id: REF, gateway: "chapa", app: "https" }),
    }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "pay.err_closed" });
    expect(startOnline.mock.calls[0][6]).toBeNull();
  });

  it("someone else's order looks like it doesn't exist", async () => {
    bearer.mockResolvedValue({ user, supabase: "client" });
    loadPay.mockResolvedValue({ ok: false, reason: "not_found", back: "/" });
    const res = await call(mobilePayInfo, new Request(`https://m.test/api/mobile/pay?kind=order&id=${REF}`));
    expect(res.status).toBe(404);
  });

  it("lists what is due and the gateways that are ready", async () => {
    bearer.mockResolvedValue({ user, supabase: "client" });
    loadPay.mockResolvedValue({ ok: true, amountMinor: 50000, title: "MZ-1", back: "/orders/x", gateways: [{ name: "chapa", mode: "test", etb_per_usd: null }] });
    const res = await call(mobilePayInfo, new Request(`https://m.test/api/mobile/pay?kind=order&id=${REF}`));
    const body = (await res.json()) as { amountMinor: number; gateways: { name: string; mode: string; label: string }[] };
    expect(body.amountMinor).toBe(50000);
    expect(body.gateways[0]).toMatchObject({ name: "chapa", mode: "test" });
    expect(body.gateways[0].label).toMatch(/telebirr/);
  });
});
