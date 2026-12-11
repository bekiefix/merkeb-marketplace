// PHONE NOTIFICATIONS (Web Push) — messages are encrypted so only the phone
// can read them, signed so push services trust them, sent only to real push
// services, and opened only on Marzeneb pages.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { b64urlDecode, b64urlEncode, encryptPayload, isValidSubscription, sendPush, vapidToken } from "../app/modules/push/webpush";
import { pushLink, pushMessage } from "../app/modules/push/push";

const enc = new TextEncoder();

type Bytes = Uint8Array<ArrayBuffer>;
async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** A pretend phone: makes keys, and decrypts like a browser does (RFC 8291). */
async function makePhone() {
  const keys = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    p256dh: b64urlEncode(pub),
    auth: b64urlEncode(auth),
    async decrypt(body: Bytes) {
      const salt = body.slice(0, 16);
      const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
      const idLen = body[20];
      const serverPub = body.slice(21, 21 + idLen);
      const cipher = body.slice(21 + idLen);
      const serverKey = await crypto.subtle.importKey("raw", serverPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
      const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: serverKey }, keys.privateKey, 256));
      const info = new Uint8Array([...enc.encode("WebPush: info\0"), ...pub, ...serverPub]);
      const ikm = await hkdf(auth, ecdh, info, 32);
      const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
      const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
      const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
      const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aes, cipher));
      expect(rs).toBe(4096);
      expect(plain[plain.length - 1]).toBe(2); // last-record padding marker
      return new TextDecoder().decode(plain.slice(0, -1));
    },
  };
}

async function makeVapid() {
  const keys = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", keys.privateKey);
  return { keys, vapid: { publicKey: b64urlEncode(pub), privateKey: jwk.d!, subject: "mailto:test@marzeneb.test" } };
}

const FCM = "https://fcm.googleapis.com/fcm/send/abc123";

describe("encryption (RFC 8291)", () => {
  it("only the phone with the matching keys can read the message", async () => {
    const phone = await makePhone();
    const body = await encryptPayload(enc.encode('{"title":"Hello"}'), phone.p256dh, phone.auth);
    expect(await phone.decrypt(body)).toBe('{"title":"Hello"}');

    const other = await makePhone();
    await expect(other.decrypt(body)).rejects.toThrow();
  });

  it("each message is encrypted differently (fresh salt and key)", async () => {
    const phone = await makePhone();
    const a = await encryptPayload(enc.encode("same"), phone.p256dh, phone.auth);
    const b = await encryptPayload(enc.encode("same"), phone.p256dh, phone.auth);
    expect(b64urlEncode(a)).not.toBe(b64urlEncode(b));
  });

  it("refuses bad keys and oversized messages", async () => {
    const phone = await makePhone();
    await expect(encryptPayload(enc.encode("x"), "short", phone.auth)).rejects.toThrow(/INVALID_SUBSCRIPTION_KEYS/);
    await expect(encryptPayload(new Uint8Array(5000), phone.p256dh, phone.auth)).rejects.toThrow(/PAYLOAD_TOO_LARGE/);
  });
});

describe("VAPID signature (RFC 8292)", () => {
  it("is a valid ES256 token for the push service, valid 12 hours", async () => {
    const { keys, vapid } = await makeVapid();
    const now = 1_800_000_000;
    const token = await vapidToken(`${FCM}?x=1`, vapid, now);
    const [h, c, s] = token.split(".");
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(h)))).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(c)))).toEqual({ aud: "https://fcm.googleapis.com", exp: now + 43200, sub: vapid.subject });
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, keys.publicKey, b64urlDecode(s), enc.encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });
});

describe("sending", () => {
  it("posts an encrypted, signed message and reports addresses that are gone", async () => {
    const phone = await makePhone();
    const { vapid } = await makeVapid();
    let seen: { url: string; headers: Headers; body: Bytes } | null = null;
    const fake = (status: number) => (async (url: string, init: RequestInit) => {
      seen = { url, headers: new Headers(init.headers), body: init.body as Bytes };
      return new Response(null, { status });
    }) as unknown as typeof fetch;

    const r = await sendPush({ endpoint: FCM, p256dh: phone.p256dh, auth: phone.auth }, { title: "Hi" }, vapid, fake(201));
    expect(r).toEqual({ ok: true, gone: false, status: 201 });
    expect(seen!.url).toBe(FCM);
    expect(seen!.headers.get("Content-Encoding")).toBe("aes128gcm");
    expect(seen!.headers.get("TTL")).toBe("86400");
    expect(seen!.headers.get("Authorization")).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${vapid.publicKey}$`));
    expect(JSON.parse(await phone.decrypt(seen!.body))).toEqual({ title: "Hi" });

    expect((await sendPush({ endpoint: FCM, ...phone }, {}, vapid, fake(410))).gone).toBe(true);
    expect((await sendPush({ endpoint: FCM, ...phone }, {}, vapid, fake(404))).gone).toBe(true);
    expect((await sendPush({ endpoint: FCM, ...phone }, {}, vapid, fake(500))).gone).toBe(false);
  });
});

describe("which addresses we accept", () => {
  const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
  it.each([
    FCM,
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
    "https://web.push.apple.com/QGx",
  ])("accepts the real push service %s", (endpoint) => {
    expect(isValidSubscription({ endpoint, ...keys })).toBe(true);
  });
  it.each([
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://evil.example.com/collect",
    "https://fcm.googleapis.com.evil.com/x",
    "https://fcm.googleapis.com:8443/x",
    "https://127.0.0.1/x",
    "https://localhost/x",
  ])("refuses %s (the server never calls other addresses)", (endpoint) => {
    expect(isValidSubscription({ endpoint, ...keys })).toBe(false);
  });
  it("refuses bad or missing keys", () => {
    expect(isValidSubscription({ endpoint: FCM, p256dh: "x", auth: keys.auth })).toBe(false);
    expect(isValidSubscription({ endpoint: FCM, p256dh: keys.p256dh, auth: "a+b/" })).toBe(false);
    expect(isValidSubscription(null)).toBe(false);
  });
});

describe("what the phone shows", () => {
  it("translates the title into the person's language and keeps links inside Marzeneb", () => {
    const m = pushMessage({ notification_id: "n1", kind: "message_new", title: "Abebe", body: "Is it still available?", link: "/messages/c1", language: "fr" });
    expect(m).toEqual({ title: "Nouveau message de Abebe", body: "Is it still available?", url: "/messages/c1", tag: "n1" });
    expect(pushMessage({ notification_id: "n2", kind: "unknown_kind", title: "🎉 Hello", body: null, link: null, language: "xx" }))
      .toEqual({ title: "Hello", body: "", url: "/notifications", tag: "n2" });
  });
  it.each(["https://evil.com", "//evil.com", "/ok\\..", null])("never links outside Marzeneb: %s", (link) => {
    expect(pushLink(link)).toBe("/notifications");
  });
});

describe("service worker", () => {
  function load() {
    const listeners: Record<string, (e: any) => void> = {};
    const shown: { title: string; options: any }[] = [];
    const opened: string[] = [];
    runInNewContext(readFileSync("public/sw.js", "utf8"), {
      self: {
        location: new URL("https://marzeneb.test"),
        addEventListener: (t: string, fn: (e: any) => void) => (listeners[t] = fn),
        registration: { showNotification: async (title: string, options: any) => void shown.push({ title, options }) },
        clients: { matchAll: async () => [], openWindow: async (u: string) => void opened.push(u), claim: async () => {} },
      },
      URL, caches: {}, fetch,
    });
    return { listeners, shown, opened };
  }
  const run = async (fn: (e: any) => void, event: any) => {
    let p: Promise<unknown> = Promise.resolve();
    fn({ ...event, waitUntil: (x: Promise<unknown>) => (p = x) });
    await p;
  };

  it("shows the notification and opens only Marzeneb pages", async () => {
    const sw = load();
    await run(sw.listeners.push, { data: { json: () => ({ title: "Order shipped", body: "On its way", url: "https://evil.com", tag: "t1" }) } });
    expect(sw.shown[0].title).toBe("Order shipped");
    expect(sw.shown[0].options.data.url).toBe("/notifications");
    await run(sw.listeners.notificationclick, { notification: { close() {}, data: { url: "/orders/1" } } });
    expect(sw.opened).toEqual(["https://marzeneb.test/orders/1"]);
  });
});
