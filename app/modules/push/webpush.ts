// Web Push, done by hand with the browser-standard Web Crypto API, so it runs
// on Cloudflare Workers with no paid service and no extra library.
//
//  • RFC 8291 — the message is encrypted so only the person's phone can read it.
//  • RFC 8292 (VAPID) — a signed token proves the message comes from Marzeneb.
//
// Kept free of Cloudflare imports so it can be tested with a fake fetch.

export type PushSubscriptionKeys = { endpoint: string; p256dh: string; auth: string };
export type VapidKeys = { publicKey: string; privateKey: string; subject: string };
export type PushResult = { ok: boolean; gone: boolean; status: number };

const enc = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;
const bytes = (text: string): Bytes => new Uint8Array(enc.encode(text));

export function b64urlEncode(bytes: Uint8Array | ArrayBuffer): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(text: string): Bytes {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** Encrypts `payload` for one phone (RFC 8291, aes128gcm). Returns the request body. */
export async function encryptPayload(payload: Uint8Array, p256dh: string, authSecret: string, opts?: {
  salt?: Bytes; serverKeys?: CryptoKeyPair;
}) {
  let uaPublic: Bytes;
  let auth: Bytes;
  try {
    uaPublic = b64urlDecode(p256dh);
    auth = b64urlDecode(authSecret);
  } catch {
    throw new Error("INVALID_SUBSCRIPTION_KEYS");
  }
  if (uaPublic.length !== 65 || auth.length !== 16) throw new Error("INVALID_SUBSCRIPTION_KEYS");
  if (payload.length > 3800) throw new Error("PAYLOAD_TOO_LARGE");

  const serverKeys = opts?.serverKeys ?? (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", serverKeys.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, serverKeys.privateKey, 256));

  const ikm = await hkdf(auth, ecdh, concat(bytes("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = opts?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, bytes("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, bytes("Content-Encoding: nonce\0"), 12);

  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const padded = concat(payload, new Uint8Array([2])); // 0x02 = last (and only) record
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, padded));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

/** The signed VAPID token for one push service (its origin is the "audience"). */
export async function vapidToken(endpoint: string, vapid: VapidKeys, nowSeconds = Math.floor(Date.now() / 1000)) {
  const pub = b64urlDecode(vapid.publicKey);
  if (pub.length !== 65) throw new Error("INVALID_VAPID_PUBLIC_KEY");
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", d: vapid.privateKey, x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33, 65)), ext: true },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const header = b64urlEncode(bytes(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64urlEncode(bytes(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSeconds + 12 * 3600, sub: vapid.subject })));
  const unsigned = `${header}.${claims}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, bytes(unsigned));
  return `${unsigned}.${b64urlEncode(sig)}`;
}

/** Sends one push message. `gone` = the phone unsubscribed; delete the address. */
export async function sendPush(sub: PushSubscriptionKeys, message: unknown, vapid: VapidKeys, fetchImpl: typeof fetch = fetch): Promise<PushResult> {
  const body = await encryptPayload(bytes(JSON.stringify(message)), sub.p256dh, sub.auth);
  const token = await vapidToken(sub.endpoint, vapid);
  const res = await fetchImpl(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: `vapid t=${token}, k=${vapid.publicKey}`,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "normal",
    },
    body,
  });
  return { ok: res.ok, gone: res.status === 404 || res.status === 410, status: res.status };
}

// Only the real push services of Chrome/Android, Firefox, Edge and Safari.
// The Worker never sends to any other address (so nobody can make it call their server).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/, /^web\.push\.apple\.com$/];

export function isPushServiceHost(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && url.port === "" && PUSH_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}

/** Is this a push address we are willing to send to? (https, a real push service, sane length) */
export function isValidSubscription(s: Partial<PushSubscriptionKeys> | null | undefined): s is PushSubscriptionKeys {
  if (!s || typeof s.endpoint !== "string" || typeof s.p256dh !== "string" || typeof s.auth !== "string") return false;
  if (s.endpoint.length > 1000 || !/^https:\/\/[^\s]+$/.test(s.endpoint)) return false;
  if (!isPushServiceHost(s.endpoint)) return false;
  return /^[A-Za-z0-9_-]{80,100}$/.test(s.p256dh) && /^[A-Za-z0-9_-]{16,32}$/.test(s.auth);
}
