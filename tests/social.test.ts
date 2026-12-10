import { describe, expect, it } from "vitest";
import { DEFAULT_NETWORKS, displayHandle, linkFor, normalizeHandle, sortLinks } from "../app/modules/stores/social";
import { isSafeSvg } from "../app/modules/design/svg";
import { qrMatrix, qrSvg } from "../app/lib/qr";

describe("social links", () => {
  it("accepts usernames or pasted profile links", () => {
    expect(normalizeHandle("tiktok", "https://www.tiktok.com/@abebe.phones?lang=en")).toBe("abebe.phones");
    expect(normalizeHandle("tiktok", "@abebe.phones")).toBe("abebe.phones");
    expect(normalizeHandle("instagram", "instagram.com/abebe_phones/")).toBe("abebe_phones");
    expect(normalizeHandle("telegram", "https://t.me/abebephones")).toBe("abebephones");
    expect(normalizeHandle("facebook", "https://www.facebook.com/profile.php?id=100012345678")).toBe("profile.php?id=100012345678");
    expect(normalizeHandle("youtube", "https://www.youtube.com/@abebephones/videos")).toBe("@abebephones");
    expect(normalizeHandle("youtube", "abebephones")).toBe("@abebephones");
    expect(normalizeHandle("x", "https://twitter.com/abebe_ph")).toBe("abebe_ph");
    expect(normalizeHandle("linkedin", "https://www.linkedin.com/company/abebe-phones/")).toBe("company/abebe-phones");
    expect(normalizeHandle("website", "https://abebe.et/shop/")).toBe("https://abebe.et/shop");
    expect(normalizeHandle("tiktok", "")).toBe("");
  });

  it("turns Ethiopian phone numbers into WhatsApp numbers", () => {
    expect(normalizeHandle("whatsapp", "0911 22 33 44")).toBe("251911223344");
    expect(normalizeHandle("whatsapp", "+251-911-223344")).toBe("251911223344");
    expect(normalizeHandle("whatsapp", "https://wa.me/251911223344")).toBe("251911223344");
    expect(displayHandle("whatsapp", "251911223344")).toBe("+251911223344");
  });

  it("refuses anything that isn't a plain username or https site", () => {
    expect(normalizeHandle("website", "http://abebe.et")).toBeNull();
    expect(normalizeHandle("website", "javascript:alert(1)")).toBeNull();
    expect(normalizeHandle("tiktok", "https://evil.example/@x")).toBeNull();
    expect(normalizeHandle("telegram", "a b")).toBeNull();
  });

  it("builds the link to the real network only", () => {
    expect(linkFor("tiktok", "abebe.phones")).toBe("https://www.tiktok.com/@abebe.phones");
    expect(linkFor("whatsapp", "251911223344")).toBe("https://wa.me/251911223344");
    expect(linkFor("telegram", "abebephones")).toBe("https://t.me/abebephones");
  });
});

describe("QR code", () => {
  it("makes the right size and an SVG", () => {
    expect(qrMatrix("A")).toHaveLength(21);
    expect(qrMatrix("https://marzeneb.com/@abebe-phones")).toHaveLength(29);
    expect(qrSvg("x")).toMatch(/^<svg [^>]*viewBox="0 0 29 29"/);
    expect(() => qrMatrix("x".repeat(300))).toThrow(/QR_TOO_LONG/);
  });
});

describe("networks added by the Designer", () => {
  const threads = { ...DEFAULT_NETWORKS[0], id: "threads", name: "Threads", builtin: false, template: "https://www.threads.net/@{handle}", prefix: "@" as const };
  it("builds links only from the pattern", () => {
    expect(normalizeHandle("threads", "@abebe.shop", threads)).toBe("abebe.shop");
    expect(normalizeHandle("threads", "https://www.threads.net/@abebe.shop?x=1", threads)).toBe("abebe.shop");
    expect(normalizeHandle("threads", "bad handle!", threads)).toBeNull();
    expect(linkFor("threads", "abebe.shop", threads)).toBe("https://www.threads.net/@abebe.shop");
    expect(linkFor("threads", "abebe", { ...threads, template: "javascript:{handle}" })).toBe("");
    expect(displayHandle("threads", "abebe", threads)).toBe("@abebe");
  });
  it("orders by the Designer's list and drops hidden ones", () => {
    const defs = [{ ...threads, sort: 5 }, { ...DEFAULT_NETWORKS[0], sort: 10 }, { ...DEFAULT_NETWORKS[3], enabled: false }];
    const links = [{ network: "tiktok", handle: "a" }, { network: "telegram", handle: "b" }, { network: "threads", handle: "c" }];
    expect(sortLinks(links, defs).map((l) => l.network)).toEqual(["threads", "tiktok"]);
    expect(sortLinks(links).map((l) => l.network)).toEqual(["tiktok", "telegram", "threads"]);
  });
  it("accepts only plain SVG icons", () => {
    expect(isSafeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z" fill="#fff"/></svg>')).toBe(true);
    expect(isSafeSvg('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><use href="#a"/></svg>')).toBe(true);
    expect(isSafeSvg("<svg><script>alert(1)</script></svg>")).toBe(false);
    expect(isSafeSvg('<svg onload="alert(1)"></svg>')).toBe(false);
    expect(isSafeSvg('<svg><a href="https://evil.example">x</a></svg>')).toBe(false);
    expect(isSafeSvg('<svg><image xlink:href="data:text/html,x"/></svg>')).toBe(false);
    expect(isSafeSvg("<html><svg></svg></html>")).toBe(false);
  });
});
