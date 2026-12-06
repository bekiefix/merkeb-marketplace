import { describe, expect, it } from "vitest";
import { chapaPhone, createGatewayCheckout, keyMode, verifyGatewayCheckout, type CheckoutRequest, type GatewayKeys } from "../app/modules/payments/gateways";

const ID = "11111111-2222-3333-4444-555555555555";
const req: CheckoutRequest = {
  checkoutId: ID, amountMinor: 50000, currency: "ETB", mode: "test", title: "MZ-1001",
  email: "a@b.et", firstName: "Abebe", lastName: "Kebede", phone: "+251911223344",
  origin: "https://marzeneb.test", cancelPath: `/orders/x`,
};
const keys: GatewayKeys = { chapa: { secretKey: "CHASECK_TEST-abc" }, stripe: { secretKey: "sk_test_abc" }, paypal: { clientId: "id", clientSecret: "sec" } };

type Call = { url: string; init?: RequestInit };
function fakeFetch(responses: Record<string, unknown>, status = 200) {
  const calls: Call[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const key = Object.keys(responses).find((k) => url.includes(k));
    return new Response(JSON.stringify(key ? responses[key] : {}), { status: key ? status : 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("Chapa", () => {
  it("creates a checkout with our reference and 2-decimal amount", async () => {
    const { f, calls } = fakeFetch({ "/transaction/initialize": { status: "success", data: { checkout_url: "https://checkout.chapa.co/x" } } });
    const r = await createGatewayCheckout("chapa", keys, req, f);
    expect(r.redirectUrl).toBe("https://checkout.chapa.co/x");
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body).toMatchObject({ amount: "500.00", currency: "ETB", tx_ref: ID, phone_number: "0911223344" });
    expect(body.return_url).toContain(`/pay/return/chapa?ref=${ID}`);
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer CHASECK_TEST-abc");
  });
  it("verifies: paid only when status is success and the reference matches", async () => {
    const ok = fakeFetch({ "/transaction/verify/": { status: "success", data: { status: "success", tx_ref: ID, amount: "500.00", currency: "ETB", reference: "APabc" } } });
    expect(await verifyGatewayCheckout("chapa", keys, "test", ID, null, ok.f)).toEqual({ paid: true, amountMinor: 50000, currency: "ETB", sessionRef: "APabc" });
    const other = fakeFetch({ "/transaction/verify/": { status: "success", data: { status: "success", tx_ref: "someone-else", amount: "500.00" } } });
    expect(await verifyGatewayCheckout("chapa", keys, "test", ID, null, other.f)).toBeNull();
    const pending = fakeFetch({ "/transaction/verify/": { status: "success", data: { status: "pending", tx_ref: ID, amount: "500" } } });
    expect((await verifyGatewayCheckout("chapa", keys, "test", ID, null, pending.f))?.paid).toBe(false);
  });
  it("phone numbers", () => {
    expect(chapaPhone("0911223344")).toBe("0911223344");
    expect(chapaPhone("+251 711 223 344")).toBe("0711223344");
    expect(chapaPhone("12345")).toBeUndefined();
  });
});

describe("Stripe", () => {
  it("creates a Checkout Session in minor units", async () => {
    const { f, calls } = fakeFetch({ "/checkout/sessions": { url: "https://checkout.stripe.com/c/pay/cs_test_1" } });
    const r = await createGatewayCheckout("stripe", keys, req, f);
    expect(r.redirectUrl).toContain("checkout.stripe.com");
    const form = new URLSearchParams(String(calls[0].init?.body));
    expect(form.get("line_items[0][price_data][unit_amount]")).toBe("50000");
    expect(form.get("line_items[0][price_data][currency]")).toBe("etb");
    expect(form.get("client_reference_id")).toBe(ID);
    expect(form.get("success_url")).toContain("session_id={CHECKOUT_SESSION_ID}");
  });
  it("verifies the session belongs to this checkout", async () => {
    const ok = fakeFetch({ "/checkout/sessions/cs_test_1": { payment_status: "paid", amount_total: 50000, currency: "etb", client_reference_id: ID } });
    expect(await verifyGatewayCheckout("stripe", keys, "test", ID, "cs_test_1", ok.f)).toEqual({ paid: true, amountMinor: 50000, currency: "ETB", sessionRef: "cs_test_1" });
    const wrong = fakeFetch({ "/checkout/sessions/cs_test_1": { payment_status: "paid", amount_total: 50000, currency: "etb", client_reference_id: "other" } });
    expect(await verifyGatewayCheckout("stripe", keys, "test", ID, "cs_test_1", wrong.f)).toBeNull();
    expect(await verifyGatewayCheckout("stripe", keys, "test", ID, "../evil", ok.f)).toBeNull();
  });
});

describe("PayPal", () => {
  it("uses the sandbox in test mode and returns the payer-action link", async () => {
    const { f, calls } = fakeFetch({
      "/v1/oauth2/token": { access_token: "T" },
      "/v2/checkout/orders": { id: "5O190127TN364715T", links: [{ rel: "payer-action", href: "https://www.sandbox.paypal.com/checkoutnow?token=5O190127TN364715T" }] },
    });
    const r = await createGatewayCheckout("paypal", keys, { ...req, currency: "USD", amountMinor: 313 }, f);
    expect(r.redirectUrl).toContain("sandbox.paypal.com");
    expect(calls.every((c) => c.url.startsWith("https://api-m.sandbox.paypal.com"))).toBe(true);
    const body = JSON.parse(String(calls[1].init?.body));
    expect(body.purchase_units[0]).toMatchObject({ custom_id: ID, amount: { currency_code: "USD", value: "3.13" } });
  });
  it("captures and checks custom_id", async () => {
    const order = { id: "5O190127TN364715T", status: "COMPLETED", purchase_units: [{ custom_id: ID, payments: { captures: [{ status: "COMPLETED", amount: { currency_code: "USD", value: "3.13" } }] } }] };
    const { f } = fakeFetch({ "/v1/oauth2/token": { access_token: "T" }, "/capture": order });
    expect(await verifyGatewayCheckout("paypal", keys, "test", ID, "5O190127TN364715T", f)).toEqual({ paid: true, amountMinor: 313, currency: "USD", sessionRef: "5O190127TN364715T" });
    const other = fakeFetch({ "/v1/oauth2/token": { access_token: "T" }, "/capture": { ...order, purchase_units: [{ ...order.purchase_units[0], custom_id: "x" }] } });
    expect(await verifyGatewayCheckout("paypal", keys, "test", ID, "5O190127TN364715T", other.f)).toBeNull();
  });
});

describe("keys", () => {
  it("refuses a gateway without keys and detects test/live keys", async () => {
    await expect(createGatewayCheckout("chapa", {}, req, fakeFetch({}).f)).rejects.toThrow("not configured");
    expect(keyMode("chapa", keys)).toBe("test");
    expect(keyMode("stripe", { stripe: { secretKey: "sk_live_x" } })).toBe("live");
    expect(keyMode("paypal", keys)).toBeNull();
  });
});
