import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { classifyDevice, classifySource, ethiopianToday, pctChange, readRange, toCsv } from "../app/modules/analytics/analytics";
import { sectionRows, SECTIONS, type Report } from "../app/modules/analytics/report";
import { AnalyticsDashboard } from "../app/components/AnalyticsDashboard";

const NOW = new Date("2026-12-07T09:00:00Z");

describe("date ranges", () => {
  it("presets, custom ranges, and limits", () => {
    expect(readRange(new URL("https://x/a"), NOW)).toEqual({ preset: "30d", from: "2026-11-08", to: "2026-12-07" });
    expect(readRange(new URL("https://x/a?range=today"), NOW)).toMatchObject({ from: "2026-12-07", to: "2026-12-07" });
    expect(readRange(new URL("https://x/a?range=ytd"), NOW)).toMatchObject({ from: "2026-01-01" });
    expect(readRange(new URL("https://x/a?from=2026-12-01&to=2027-05-01"), NOW)).toEqual({ preset: "custom", from: "2026-12-01", to: "2026-12-07" });
    expect(readRange(new URL("https://x/a?from=2020-01-01&to=2026-12-07"), NOW).from).toBe("2024-09-29"); // max 800 days
    expect(readRange(new URL("https://x/a?from=bad&to=2026-12-07"), NOW).preset).toBe("30d");
    expect(ethiopianToday(new Date("2026-12-06T22:30:00Z"))).toBe("2026-12-07"); // already tomorrow in Addis
  });
  it("percent change", () => {
    expect(pctChange(150, 100)).toBe(50);
    expect(pctChange(50, 100)).toBe(-50);
    expect(pctChange(5, 0)).toBeNull();
    expect(pctChange(0, 0)).toBe(0);
  });
});

describe("visit details", () => {
  it("sources and devices", () => {
    expect(classifySource("https://www.google.com/search?q=x", null, "marzeneb.com")).toBe("google");
    expect(classifySource("https://t.me/somechannel", null, "marzeneb.com")).toBe("telegram");
    expect(classifySource("https://l.facebook.com/", null, "marzeneb.com")).toBe("facebook");
    expect(classifySource("https://marzeneb.com/store/a", null, "marzeneb.com")).toBe("internal");
    expect(classifySource("", null, "marzeneb.com")).toBe("direct");
    expect(classifySource("https://news.example.org/a", null, "marzeneb.com")).toBe("news.example.org");
    expect(classifySource("https://google.com", "Telegram_Ads!", "marzeneb.com")).toBe("telegram_ads");
    expect(classifyDevice("Mozilla/5.0 (Linux; Android 13; SM-A145F) Mobile Safari")).toBe("mobile");
    expect(classifyDevice("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("tablet");
    expect(classifyDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("desktop");
  });
  it("CSV is safe in spreadsheets", () => {
    expect(toCsv([{ a: "=SUM(A1)", b: 'say "hi", ok' }])).toBe('a,b\r\n\'=SUM(A1),"say ""hi"", ok"\r\n');
  });
});

const kpis = { gmv: 250000, orders: 3, buyers: 2, aov: 83333, commission: 12500, service_fees: 3000, refunds: 0, cancelled: 1, visitors: 40, page_views: 120, listing_views: 50, conversion: 5, new_users: 4, new_stores: 1, new_listings: 6 };
const report: Report = {
  range: { from: "2026-12-01", to: "2026-12-07", days: 7, step: "day" },
  money: true, kpis, previous: { ...kpis, gmv: 100000, orders: 1, visitors: 20 },
  series: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-0${i + 1}`, gmv: i * 10000, orders: i % 3, visitors: 5 + i, page_views: 15 + i, signups: 1 })),
  previous_series: Array.from({ length: 7 }, (_, i) => ({ day: `2026-11-2${i + 4}`, gmv: i * 5000, orders: 1, visitors: 3, page_views: 9, signups: 0 })),
  sales: {
    departments: [{ name: "physical", gmv: 200000, units: 3, orders: 2 }, { name: "digital", gmv: 50000, units: 1, orders: 1 }],
    categories: [{ name: "Phones", gmv: 200000, units: 3 }], stores: [{ name: "Phone Store", slug: "phone-store", gmv: 200000, orders: 2 }],
    listings: [{ id: "1", title: "Phone X", gmv: 200000, units: 2, views: 30 }], cities: [{ name: "Addis Ababa", orders: 3, gmv: 250000 }],
    statuses: [{ name: "paid", orders: 2 }, { name: "cancelled", orders: 1 }], payment_modes: [{ name: "platform", orders: 3, gmv: 250000 }],
    payment_methods: [{ name: "chapa", orders: 3 }], repeat_buyers: 50,
  },
  traffic: {
    sources: [{ name: "google", visits: 10 }, { name: "telegram", visits: 5 }], devices: [{ name: "mobile", visits: 30 }], countries: [{ name: "ET", visits: 35 }],
    kinds: [{ name: "listing", visits: 50 }], hours: Array.from({ length: 24 }, (_, h) => ({ hour: h, visits: h })), pages: [{ path: "/", views: 40, visitors: 30 }],
    funnel: [{ step: "visited", count: 40 }, { step: "viewed_listing", count: 20 }, { step: "opened_cart", count: 6 }, { step: "opened_checkout", count: 4 }, { step: "paid", count: 2 }],
  },
  marketplace: {
    listings_by_department: [{ name: "physical", count: 10 }], listings_by_status: [{ name: "active", count: 10 }], stores: { active: 5, verified: 2, selling: 1 },
    store_cities: [{ name: "Adama", count: 2 }], users: { total: 50, sellers: 5, active_buyers: 2 },
    delivery: { by_status: [], avg_hours: null, fees: 0, couriers_approved: 1 }, referrals: { points_awarded: 0, by_kind: [], withdrawals: 0, withdrawn: 0 },
    support: { disputes_opened: 0, disputes_resolved: 0, tickets_opened: 1, tickets_closed: 1, ticket_categories: [{ name: "orders", count: 1 }] },
    reviews: { count: 1, average: 5, stars: [5, 4, 3, 2, 1].map((s) => ({ stars: s, count: s === 5 ? 1 : 0 })) },
    search: { top: [{ name: "iphone", count: 9 }], zero: [], zero_share: 10 }, promotions: { active: 1, paid: 1, revenue: 50000, impressions: 400, clicks: 12 },
  },
  live: 2,
};

describe("reports", () => {
  it("every CSV section turns into rows", () => {
    for (const s of SECTIONS) expect(Array.isArray(sectionRows(report, s))).toBe(true);
    expect(sectionRows(report, "summary").find((r) => r.metric === "gmv")).toMatchObject({ this_period: "2500.00", previous_period: "1000.00" });
    expect(sectionRows(report, "funnel")).toHaveLength(5);
  });
  it("the dashboard renders for admins (with money) and moderators (without)", () => {
    const render = (r: Report) => {
      const Stub = createRoutesStub([{ path: "/", Component: () => <AnalyticsDashboard scope="admin" report={r} preset="7d" base="/admin/analytics" /> }]);
      return renderToString(<Stub initialEntries={["/"]} />).replace(/<!-- -->/g, "");
    };
    const html = render(report);
    expect(html).toContain("Sales (GMV)");
    expect(html).toContain("ETB 2.5K");
    expect(html).toContain("+150%");
    expect(html).toContain("From visit to purchase");
    expect(html).toContain("Telegram");
    const { gmv: _g, aov: _a, commission: _c, service_fees: _s, refunds: _r, ...noMoney } = kpis;
    const mod = render({ ...report, money: false, kpis: noMoney as typeof kpis, previous: noMoney as typeof kpis });
    expect(mod).not.toContain("Sales (GMV)");
    expect(mod).toContain("money figures are visible to admins only");
  });
});
