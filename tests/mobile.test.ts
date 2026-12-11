// PHONE TAB BAR — shows on public pages, never on dashboards (they have
// their own) or on full-screen/focused pages; each tab lights up on its pages.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PHONE_TABS, showPhoneTabs } from "../app/components/PhoneTabBar";

describe("where the phone tab bar shows", () => {
  it.each(["/", "/search", "/d/physical", "/c/phones", "/store/tea-shop", "/store/tea-shop/green-tea", "/help", "/privacy"])("shows on %s", (path) => {
    expect(showPhoneTabs(path, ["root", "routes/x"])).toBe(true);
  });
  it.each(["/watch", "/watch/abc", "/checkout", "/pay/order/1", "/login", "/signup", "/auth/callback", "/welcome"])("hidden on %s", (path) => {
    expect(showPhoneTabs(path, ["root"])).toBe(false);
  });
  it("hidden on dashboard pages (they have their own tab bar)", () => {
    expect(showPhoneTabs("/account", ["root", "routes/dashboard-layout", "routes/account"])).toBe(false);
  });
  it("the dashboard layout id it relies on still exists", () => {
    expect(readFileSync("app/routes.ts", "utf8")).toContain('layout("routes/dashboard-layout.tsx"');
  });
});

describe("tabs", () => {
  const active = (path: string) => PHONE_TABS.filter((t) => t.match(path)).map((t) => t.href);
  it("exactly one tab lights up on its pages", () => {
    expect(active("/")).toEqual(["/"]);
    expect(active("/store/tea-shop")).toEqual(["/"]);
    expect(active("/search")).toEqual(["/search"]);
    expect(active("/messages/123")).toEqual(["/messages"]);
    expect(active("/account/profile")).toEqual(["/account"]);
    expect(active("/help")).toEqual([]);
  });
  it("every tab links inside Marzeneb", () => {
    for (const t of PHONE_TABS) expect(t.href).toMatch(/^\/[a-z]*$/);
  });
});
