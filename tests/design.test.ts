import { describe, expect, it } from "vitest";
import { cleanDesign, contrast, DEFAULT_THEME, pick, safeHref, shades, themeCss } from "../app/modules/design/design";
import { readCategoryFilters, toMinor, activeFilterCount } from "../app/modules/catalog/category-filters";

describe("site design helpers", () => {
  it("the default theme adds no CSS; a new colour overrides the brand shades", () => {
    expect(themeCss(DEFAULT_THEME)).toBe("");
    const css = themeCss({ ...DEFAULT_THEME, brand: "#1a3c8f", radius: "square" });
    expect(css).toMatch(/^:root\{/);
    expect(css).toContain("--color-brand-700:#1a3c8f");
    expect(css).toContain("--radius-xl:0.25rem");
    expect(css).not.toContain("--color-gold");
  });

  it("shades go from light to dark around the chosen colour", () => {
    const s = shades("#0f4c4a", 700);
    expect(s[700]).toBe("#0f4c4a");
    expect(contrast(s[50], "#000000")).toBeGreaterThan(contrast(s[500], "#000000"));
    expect(contrast(s[950], "#ffffff")).toBeGreaterThan(contrast(s[700], "#ffffff"));
  });

  it("links: only Marzeneb pages or https", () => {
    expect(safeHref("/d/service")).toBe("/d/service");
    expect(safeHref("https://t.me/marzeneb")).toBe("https://t.me/marzeneb");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("//evil.example")).toBeNull();
    expect(safeHref("http://plain.example")).toBeNull();
    expect(safeHref("/a b")).toBeNull();
  });

  it("cleans what the Designer sends and warns about unreadable colours", () => {
    const { design, errors } = cleanDesign({
      theme: { ...DEFAULT_THEME, text: "#f0f0f0", background: "#ffffff", font: "comic" },
      menu: [{ href: "javascript:x", label: { en: "Bad" } }, { href: "/help", label: { en: "Help", am: "እገዛ", xx: "no" } }],
      footer: [{ title: { en: "" }, links: [] }],
      home: [{ type: "slideshow" }, { type: "slideshow" }, { type: "row", source: "category:phones", title: { en: "Phones" } }, { type: "row", source: "evil", title: { en: "x" } }],
      announcement: { enabled: true, text: { am: "ሰላም" } },
    });
    expect(design.theme.font).toBe("inter");
    expect(design.menu).toEqual([{ href: "/help", label: { en: "Help", am: "እገዛ" } }]);
    expect(design.footer).toEqual([]);
    expect(design.home.map((h) => h.type)).toEqual(["slideshow", "row"]);
    expect(errors.join(" ")).toMatch(/too similar/);
    expect(errors.join(" ")).toMatch(/announcement in English/);
  });

  it("picks the visitor's language, then English", () => {
    expect(pick({ en: "Help", am: "እገዛ" }, "am")).toBe("እገዛ");
    expect(pick({ en: "Help" }, "fr")).toBe("Help");
    expect(pick(undefined, "en")).toBe("");
  });
});

describe("category filters", () => {
  it("reads only safe values from the address", () => {
    const f = readCategoryFilters(new URL("https://x.test/c/phones?min=100&max=abc&deals=1&city=Addis%20Ababa&verified=0"));
    expect(f).toEqual({ min: "100", max: "", deals: true, verified: false, city: "Addis Ababa" });
    expect(toMinor(f.min)).toBe(10000);
    expect(activeFilterCount(f)).toBe(3);
    expect(readCategoryFilters(new URL("https://x.test/c/p?city=<script>")).city).toBe("");
  });
});

describe("watch layout", () => {
  it("keeps every part, drops unknown ones and falls back to safe choices", async () => {
    const { cleanWatch, DEFAULT_WATCH } = await import("../app/modules/design/design");
    expect(cleanWatch(undefined)).toEqual(DEFAULT_WATCH);
    const w = cleanWatch({ order: ["social", "evil", "buy", "social"], hidden: ["caption", "x"], actions: "top", buyColor: "red", buyLabel: { en: "Shop now please now", am: "ግዛ" }, itemSize: "cards", overlay: "dark" });
    expect(w.order).toEqual(["social", "buy", "store", "title", "caption"]);
    expect(w.hidden).toEqual(["caption"]);
    expect(w.actions).toBe("side");
    expect(w.buyColor).toBe("red");
    expect(w.buyLabel).toEqual({ en: "Shop now please", am: "ግዛ" });
  });
});
