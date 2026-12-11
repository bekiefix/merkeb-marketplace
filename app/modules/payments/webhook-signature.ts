// Checking that a webhook really comes from the payment company.
//
// Marzeneb never settles a payment because a webhook says so: it always asks
// the gateway again with its secret key (see gateways.server.ts). The
// signature check is a second lock in front of that: when the webhook secret
// is set, a message without a valid signature is refused straight away and
// nothing is looked up.
//
//  • Chapa: "x-chapa-signature" = HMAC-SHA256(secret hash, raw body), or
//    "chapa-signature" = HMAC-SHA256(secret hash, secret hash). The secret
//    hash is the one typed in Chapa's dashboard → Webhooks (CHAPA_WEBHOOK_SECRET).
//  • Stripe: "Stripe-Signature: t=<time>,v1=<sig>", sig = HMAC-SHA256(whsec_…,
//    "<time>.<raw body>"), at most 5 minutes old (STRIPE_WEBHOOK_SECRET).
//
// Kept free of Cloudflare imports so it can be tested directly.

const encoder = new TextEncoder();

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compares two hex strings in constant time (no early exit). */
export function sameHex(a: string, b: string) {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0 && x.length > 0;
}

export async function verifyChapaSignature(rawBody: string, headers: Headers, secret: string) {
  const bodySig = headers.get("x-chapa-signature");
  const secretSig = headers.get("chapa-signature");
  if (!bodySig && !secretSig) return false;
  if (bodySig && sameHex(bodySig, await hmacHex(secret, rawBody))) return true;
  if (secretSig && sameHex(secretSig, await hmacHex(secret, secret))) return true;
  return false;
}

export const STRIPE_TOLERANCE_SECONDS = 300;

export async function verifyStripeSignature(rawBody: string, header: string | null, secret: string, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!header) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const time = Number(parts.find(([k]) => k === "t")?.[1]);
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
  if (!Number.isInteger(time) || sigs.length === 0) return false;
  if (Math.abs(nowSeconds - time) > STRIPE_TOLERANCE_SECONDS) return false;
  const expected = await hmacHex(secret, `${time}.${rawBody}`);
  return sigs.some((s) => sameHex(s, expected));
}

/** For tests and tools: the signature a sender would put on this body. */
export const signForTest = { hmacHex };
