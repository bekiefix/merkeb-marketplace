// The shape of a report from admin_analytics() / seller_analytics(),
// and how each section becomes rows for a CSV download.

type Named = { name: string; [k: string]: unknown };

export type Kpis = {
  gmv?: number; orders: number; buyers: number; aov?: number | null; commission?: number; service_fees?: number; refunds?: number;
  cancelled: number; visitors: number; page_views: number; listing_views: number; conversion: number | null;
  new_users: number | null; new_stores: number | null; new_listings: number;
};

export type Report = {
  range: { from: string; to: string; days: number; step: "day" | "week" };
  money: boolean;
  kpis: Kpis;
  previous: Kpis;
  series: { day: string; gmv?: number; orders: number; visitors: number; page_views: number; signups: number | null }[];
  previous_series: { day: string; gmv?: number; orders: number; visitors: number; page_views: number; signups: number | null }[];
  sales: {
    departments: (Named & { gmv?: number; units: number; orders: number })[];
    categories: (Named & { gmv?: number; units: number })[];
    stores: (Named & { slug: string; gmv?: number; orders: number })[] | null;
    listings: { id: string; title: string; gmv?: number; units: number; views: number }[];
    cities: (Named & { orders: number; gmv?: number })[];
    statuses: (Named & { orders: number })[];
    payment_modes: (Named & { orders: number; gmv?: number })[];
    payment_methods: (Named & { orders: number })[];
    repeat_buyers: number | null;
  };
  traffic: {
    sources: (Named & { visits: number })[];
    devices: (Named & { visits: number })[];
    countries: (Named & { visits: number })[];
    kinds: (Named & { visits: number })[];
    hours: { hour: number; visits: number }[];
    pages: { path: string; views: number; visitors: number }[];
    funnel: { step: string; count: number | null }[];
  };
  marketplace?: {
    listings_by_department: (Named & { count: number })[];
    listings_by_status: (Named & { count: number })[];
    stores: { active: number; verified: number; selling: number };
    store_cities: (Named & { count: number })[];
    users: { total: number; sellers: number; active_buyers: number };
    delivery: { by_status: (Named & { count: number })[]; avg_hours: number | null; fees: number | null; couriers_approved: number };
    referrals: { points_awarded: number; by_kind: (Named & { points: number })[]; withdrawals: number; withdrawn: number | null };
    support: { disputes_opened: number; disputes_resolved: number; tickets_opened: number; tickets_closed: number; ticket_categories: (Named & { count: number })[] };
    reviews: { count: number; average: number | null; stars: { stars: number; count: number }[] };
    search: { top: (Named & { count: number })[]; zero: (Named & { count: number })[]; zero_share: number | null };
    promotions: { active: number; paid: number; revenue: number | null; impressions: number; clicks: number };
  };
  listings?: { id: string; title: string; slug: string; status: string; views: number; visitors: number; orders: number; gmv: number; in_carts: number; review_count: number; rating: number | null }[];
  reviews?: { count: number; average: number | null; stars: { stars: number; count: number }[] };
  live: number;
};

export const SECTIONS = [
  "summary", "daily", "departments", "categories", "stores", "listings", "cities", "statuses", "payments",
  "sources", "devices", "countries", "pages", "hours", "funnel",
] as const;
export type Section = (typeof SECTIONS)[number];

const birrNum = (minor: number | undefined | null) => (minor === undefined || minor === null ? undefined : (Number(minor) / 100).toFixed(2));

/** Plain rows for a CSV file. Money columns are in birr. */
export function sectionRows(r: Report, section: Section): Record<string, unknown>[] {
  const s = r.sales, t = r.traffic;
  switch (section) {
    case "summary": {
      const keys = Object.keys(r.kpis) as (keyof Kpis)[];
      const money = new Set(["gmv", "aov", "commission", "service_fees", "refunds"]);
      return keys.map((k) => ({
        metric: k,
        this_period: money.has(k) ? birrNum(r.kpis[k] as number) : r.kpis[k],
        previous_period: money.has(k) ? birrNum(r.previous[k] as number) : r.previous[k],
        from: r.range.from, to: r.range.to,
      }));
    }
    case "daily":
      return r.series.map((d) => ({ [r.range.step]: d.day, ...(d.gmv !== undefined ? { sales_etb: birrNum(d.gmv) } : {}), orders: d.orders, visitors: d.visitors, page_views: d.page_views, ...(d.signups !== null ? { signups: d.signups } : {}) }));
    case "departments":
      return s.departments.map((d) => ({ department: d.name, ...(d.gmv !== undefined ? { sales_etb: birrNum(d.gmv) } : {}), orders: d.orders, units: d.units }));
    case "categories":
      return s.categories.map((d) => ({ category: d.name, ...(d.gmv !== undefined ? { sales_etb: birrNum(d.gmv) } : {}), units: d.units }));
    case "stores":
      return (s.stores ?? []).map((d) => ({ store: d.name, slug: d.slug, ...(d.gmv !== undefined ? { sales_etb: birrNum(d.gmv) } : {}), orders: d.orders }));
    case "listings":
      return r.listings
        ? r.listings.map((l) => ({ listing: l.title, status: l.status, views: l.views, visitors: l.visitors, orders: l.orders, sales_etb: birrNum(l.gmv), in_carts: l.in_carts, conversion_pct: l.visitors ? ((100 * l.orders) / l.visitors).toFixed(1) : "", reviews: l.review_count, rating: l.rating }))
        : s.listings.map((l) => ({ listing: l.title, ...(l.gmv !== undefined ? { sales_etb: birrNum(l.gmv) } : {}), units: l.units, views: l.views }));
    case "cities":
      return s.cities.map((d) => ({ city: d.name, orders: d.orders, ...(d.gmv !== undefined ? { sales_etb: birrNum(d.gmv) } : {}) }));
    case "statuses":
      return s.statuses.map((d) => ({ status: d.name, orders: d.orders }));
    case "payments":
      return [
        ...s.payment_modes.map((d) => ({ type: "mode", name: d.name, orders: d.orders, ...(d.gmv !== undefined ? { sales_etb: birrNum(d.gmv) } : {}) })),
        ...s.payment_methods.map((d) => ({ type: "method", name: d.name, orders: d.orders })),
      ];
    case "sources":
      return t.sources.map((d) => ({ source: d.name, visits: d.visits }));
    case "devices":
      return t.devices.map((d) => ({ device: d.name, visitors: d.visits }));
    case "countries":
      return t.countries.map((d) => ({ country: d.name, visitors: d.visits }));
    case "pages":
      return t.pages.map((d) => ({ page: d.path, views: d.views, visitors: d.visitors }));
    case "hours":
      return t.hours.map((d) => ({ hour_ethiopia: d.hour, page_views: d.visits }));
    case "funnel":
      return t.funnel.filter((f) => f.count !== null).map((f) => ({ step: f.step, people: f.count }));
  }
}
