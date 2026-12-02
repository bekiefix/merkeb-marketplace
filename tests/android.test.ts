// ANDROID APP — the file that lets the Marzeneb Android app (APK) open the
// website full screen, without a browser address bar ("Digital Asset Links").
// It's added after you create the app with PWABuilder. Until then this test is skipped.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FILE = "public/.well-known/assetlinks.json";

describe.skipIf(!existsSync(FILE))("Android app link file", () => {
  const links = JSON.parse(readFileSync(FILE, "utf8"));

  it("is a list with at least one Android app", () => {
    expect(Array.isArray(links)).toBe(true);
    expect(links.length).toBeGreaterThan(0);
  });

  it("gives the app permission to open this website", () => {
    for (const entry of links) {
      expect(entry.relation).toContain("delegate_permission/common.handle_all_urls");
      expect(entry.target.namespace).toBe("android_app");
      expect(entry.target.package_name).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
    }
  });

  it("contains real signing fingerprints (not a placeholder)", () => {
    for (const entry of links) {
      expect(entry.target.sha256_cert_fingerprints.length).toBeGreaterThan(0);
      for (const fp of entry.target.sha256_cert_fingerprints) {
        expect(fp).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
      }
    }
  });

  it("never contains passwords or keys", () => {
    const text = readFileSync(FILE, "utf8").toLowerCase();
    for (const word of ["password", "keystore", "secret", "private"]) expect(text).not.toContain(word);
  });
});
