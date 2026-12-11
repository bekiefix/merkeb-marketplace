// Makes a new pair of VAPID keys for phone notifications (Web Push).
// Run once:  node scripts/vapid-keys.mjs
// Then save BOTH values as Cloudflare secrets (see docs/PUSH-NOTIFICATIONS.md).
// The private key must never be committed, pasted in chat, or shared.
const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicKey = b64url(await crypto.subtle.exportKey("raw", keys.publicKey));
const { d } = await crypto.subtle.exportKey("jwk", keys.privateKey);
console.log("VAPID_PUBLIC_KEY=" + publicKey);
console.log("VAPID_PRIVATE_KEY=" + d);
