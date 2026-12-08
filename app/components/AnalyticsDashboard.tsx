import { useEffect } from "react";
import { Form, useFetcher } from "react-router";
import { BarList, Card, Columns, Funnel, LineChart, SERIES, StatTile } from "./charts";
import {
  birr, COUNTRY_NAME, FUNNEL_LABEL, KIND_LABEL, num, pct, pctChange, PRESETS, rangeQuery, shortDate, SOURCE_LABEL, STATUS_LABEL, type PresetId,
} from "../modules/analytics/analytics";
import type { Report, Section } from "../modules/analytics/report";

const DEPT_LABEL: Record<string, string> = { physical: "Physical products", digital: "Digital products", service: "Services" };
const DEPT_COLOR: Record<string, string> = { "Physical products": SERIES[0], "Digital products": SERIES[1], Services: SERIES[2] };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");

function LiveBadge() {
  const live = useFetcher<{ visitors: number; pages: { path: string; visitors: number }[] }>();
  useEffect(() => {
    live.load("/analytics/live");
    const id = setInterval(() => { if (document.visibilityState === "visible") live.load("/analytics/live"); }, 30_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const n = live.data?.visitors;
  return (
    <details className="relative print:hidden">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink ring-1 ring-brand-100">
        <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-500 opacity-60" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-brand-600" />
        </span>
        Live now: {n === undefined ? "…" : n} {n === 1 ? "visitor" : "visitors"}
      </summary>
      <div className="absolute end-0 z-20 mt-2 w-72 rounded-2xl border border-brand-100 bg-white p-3 text-sm shadow-lg">
        <p className="text-xs text-slate-500">Last 5 minutes · updates every 30 seconds</p>
        <ul className="mt-2 space-y-1">
          {(live.data?.pages ?? []).length === 0 && <li className="text-slate-500">Nobody right now.</li>}
          {(live.data?.pages ?? []).map((p) => <li key={p.path} className="flex justify-between gap-2"><span className="truncate">{p.path}</span><span>{p.visitors}</span></li>)}
        </ul>
      </div>
    </details>
  );
}

function Controls({ scope, preset, from, to, base }: { scope: "admin" | "seller"; preset: PresetId; from: string; to: string; base: string }) {
  const q = rangeQuery({ preset, from, to });
  const exportLinks: [Section, string][] = [
    ["summary", "Summary"], ["daily", "Day by day"], ["departments", "Departments"], ["categories", "Categories"],
    ...(scope === "admin" ? [["stores", "Top stores"] as [Section, string]] : []),
    ["listings", scope === "admin" ? "Top listings" : "All my listings"], ["cities", "Cities"], ["statuses", "Order statuses"], ["payments", "Payments"],
    ["sources", "Traffic sources"], ["devices", "Devices"], ["countries", "Countries"], ["pages", "Top pages"], ["hours", "Hours"], ["funnel", "Funnel"],
  ];
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <nav aria-label="Period" className="flex flex-wrap gap-1 rounded-full bg-white p-1 ring-1 ring-brand-100">
        {PRESETS.map((p) => (
          <a key={p.id} href={`${base}?range=${p.id}`} aria-current={preset === p.id ? "page" : undefined}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold ${preset === p.id ? "bg-brand-700 text-white" : "text-brand-800 hover:bg-brand-50"}`}>{p.label}</a>
        ))}
      </nav>
      <Form method="get" className="flex flex-wrap items-center gap-1 rounded-full bg-white px-3 py-1 text-sm ring-1 ring-brand-100">
        <label htmlFor="a-from" className="sr-only">From</label>
        <input id="a-from" type="date" name="from" defaultValue={from} required className="rounded-lg px-1 py-1" />
        <span aria-hidden="true">→</span>
        <label htmlFor="a-to" className="sr-only">To</label>
        <input id="a-to" type="date" name="to" defaultValue={to} required className="rounded-lg px-1 py-1" />
        <button className="rounded-full bg-cream px-3 py-1 font-semibold text-brand-800">Apply</button>
      </Form>
      <details className="relative">
        <summary className="cursor-pointer list-none rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-100">⬇️ Download CSV</summary>
        <ul className="absolute z-20 mt-2 max-h-80 w-56 overflow-auto rounded-2xl border border-brand-100 bg-white p-2 text-sm shadow-lg">
          {exportLinks.map(([id, label]) => (
            <li key={id}><a href={`/analytics/export?scope=${scope}&section=${id}&${q}`} className="block rounded-lg px-3 py-1.5 hover:bg-cream">{label}</a></li>
          ))}
        </ul>
      </details>
      <button type="button" onClick={() => window.print()} className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-100">🖨️ Print / PDF</button>
      <div className="ms-auto"><LiveBadge /></div>
    </div>
  );
}

export function AnalyticsDashboard({ scope, report, preset, base, storeSlug }: { scope: "admin" | "seller"; report: Report; preset: PresetId; base: string; storeSlug?: string }) {
  const k = report.kpis, p = report.previous, s = report.sales, t = report.traffic, m = report.marketplace;
  const money = report.money;
  const ch = (a?: number | null, b?: number | null) => pctChange(a ?? null, b ?? null);
  const label = (iso: string) => shortDate(iso);
  // This period, with the period before laid over it point by point (dashed)
  const prevSeries = (key: "gmv" | "orders" | "visitors" | "signups") =>
    report.series.map((d, i) => ({ x: label(d.day), y: Number(d[key] ?? 0), prev: report.previous_series[i] ? Number(report.previous_series[i][key] ?? 0) : null }));
  const sections = [
    ["overview", "Overview"], ["sales", "Sales"], ["traffic", "Traffic"],
    ...(scope === "seller" ? [["products", "Products"]] : []),
    ...(scope === "admin" ? [["marketplace", "Marketplace"]] : []),
  ];
  const funnel = t.funnel.filter((f) => f.count !== null).map((f) => ({ name: FUNNEL_LABEL[f.step] ?? f.step, count: Number(f.count) }));

  return (
    <div className="space-y-6">
      <Controls scope={scope} preset={preset} from={report.range.from} to={report.range.to} base={base} />
      <p className="text-sm text-slate-600">
        {shortDate(report.range.from)} – {shortDate(report.range.to)} {report.range.to.slice(0, 4)} · {report.range.days} days · compared with the {report.range.days} days before
        {!money && " · money figures are visible to admins only"}
        <span className="hidden print:inline"> · Marzeneb {scope === "admin" ? "marketplace" : "store"} report</span>
      </p>
      <nav aria-label="Sections" className="sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto bg-cream/95 px-1 py-2 backdrop-blur print:hidden">
        {sections.map(([id, name]) => <a key={id} href={`#${id}`} className="rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50">{name}</a>)}
      </nav>

      {/* OVERVIEW */}
      <section id="overview" className="scroll-mt-20 space-y-4">
        <h2 className="text-xl font-bold text-ink">Overview</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {money && <StatTile label="Sales (GMV)" value={birr(k.gmv, true)} delta={ch(k.gmv, p.gmv)} />}
          <StatTile label="Paid orders" value={num(k.orders)} delta={ch(k.orders, p.orders)} />
          {money && <StatTile label="Average order" value={birr(k.aov ?? null, true)} delta={ch(k.aov, p.aov)} />}
          <StatTile label="Buyers" value={num(k.buyers)} delta={ch(k.buyers, p.buyers)} />
          <StatTile label="Visitors" value={num(k.visitors, true)} delta={ch(k.visitors, p.visitors)} />
          <StatTile label="Page views" value={num(k.page_views, true)} delta={ch(k.page_views, p.page_views)} />
          <StatTile label="Conversion (buyers ÷ visitors)" value={pct(k.conversion)} delta={ch(k.conversion, p.conversion)} />
          <StatTile label="Cancelled orders" value={num(k.cancelled)} delta={ch(k.cancelled, p.cancelled)} upIsGood={false} />
          {money && <StatTile label={scope === "admin" ? "Commission earned" : "Commission paid"} value={birr(k.commission, true)} delta={ch(k.commission, p.commission)} upIsGood={scope === "admin"} />}
          {money && scope === "admin" && <StatTile label="Service fees" value={birr(k.service_fees, true)} delta={ch(k.service_fees, p.service_fees)} />}
          {money && <StatTile label="Refunded" value={birr(k.refunds, true)} delta={ch(k.refunds, p.refunds)} upIsGood={false} />}
          {scope === "admin" && <StatTile label="New users" value={num(k.new_users)} delta={ch(k.new_users, p.new_users)} />}
          {scope === "admin" && <StatTile label="New stores" value={num(k.new_stores)} delta={ch(k.new_stores, p.new_stores)} />}
          <StatTile label="New listings" value={num(k.new_listings)} delta={ch(k.new_listings, p.new_listings)} />
          <StatTile label="Repeat buyers" value={pct(s.repeat_buyers)} hint="Bought more than once in this period" />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {money && (
            <Card title="Sales over time" subtitle={`Paid orders, per ${report.range.step}`}>
              <LineChart points={prevSeries("gmv")} format={(n) => birr(n, true)} label="Sales" />
            </Card>
          )}
          <Card title="Orders over time" subtitle={`Paid orders, per ${report.range.step}`}>
            <LineChart points={prevSeries("orders")} format={(n) => num(Math.round(n))} label="Orders" integer />
          </Card>
          <Card title="Visitors over time" subtitle={`Daily unique visitors${report.range.step === "week" ? ", added up per week" : ""}`}>
            <LineChart points={prevSeries("visitors")} format={(n) => num(Math.round(n), true)} label="Visitors" integer />
          </Card>
          {scope === "admin" && (
            <Card title="Sign-ups over time" subtitle={`New accounts, per ${report.range.step}`}>
              <LineChart points={prevSeries("signups")} format={(n) => num(Math.round(n))} label="Sign-ups" integer />
            </Card>
          )}
        </div>
      </section>

      {/* SALES */}
      <section id="sales" className="scroll-mt-20 space-y-4">
        <h2 className="text-xl font-bold text-ink">Sales</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="By department" subtitle={money ? "Share of sales" : "Share of orders"}>
            <BarList rows={s.departments.map((d) => ({ name: DEPT_LABEL[d.name] ?? d.name, value: Number(money ? d.gmv : d.orders), note: `${d.orders} orders · ${d.units} units` }))}
              format={money ? (n) => birr(n, true) : num} colorOf={(n) => DEPT_COLOR[n] ?? SERIES[0]} valueLabel={money ? "Sales" : "Orders"} />
          </Card>
          <Card title="Top categories" subtitle={money ? "Sales" : "Units sold"}>
            <BarList rows={s.categories.map((d) => ({ name: d.name, value: Number(money ? d.gmv : d.units), note: `${d.units} units` }))} format={money ? (n) => birr(n, true) : num} />
          </Card>
          {scope === "admin" && s.stores && (
            <Card title="Top stores" subtitle={money ? "Sales" : "Orders"}>
              <BarList rows={s.stores.map((d) => ({ name: d.name, value: Number(money ? d.gmv : d.orders), href: `/store/${d.slug}`, note: `${d.orders} orders` }))} format={money ? (n) => birr(n, true) : num} />
            </Card>
          )}
          <Card title="Top selling listings" subtitle={money ? "Sales (hover for units and views)" : "Units sold"}>
            <BarList rows={s.listings.map((d) => ({ name: d.title, value: Number(money ? d.gmv : d.units), note: `${d.units} sold · ${d.views} views · ${d.views ? ((100 * d.units) / d.views).toFixed(1) : "—"}% bought per view` }))} format={money ? (n) => birr(n, true) : num} />
          </Card>
          <Card title="Buyers' cities" subtitle="Paid orders by delivery city">
            <BarList rows={s.cities.map((d) => ({ name: d.name, value: Number(d.orders) }))} format={num} valueLabel="Orders" />
          </Card>
          <Card title="Order status" subtitle="All orders created in this period">
            <BarList rows={s.statuses.map((d) => ({ name: STATUS_LABEL[d.name] ?? cap(d.name), value: Number(d.orders) }))} format={num} valueLabel="Orders" />
          </Card>
          <Card title="How buyers paid" subtitle="Through Marzeneb vs directly to the seller">
            <BarList rows={s.payment_modes.map((d) => ({ name: d.name === "platform" ? "Through Marzeneb" : "Directly to seller", value: Number(d.orders) }))} format={num} valueLabel="Orders" />
          </Card>
          <Card title="Payment methods" subtitle="Gateway or the transfer method reported">
            <BarList rows={s.payment_methods.map((d) => ({ name: cap(d.name), value: Number(d.orders) }))} format={num} valueLabel="Orders" />
          </Card>
        </div>
      </section>

      {/* TRAFFIC */}
      <section id="traffic" className="scroll-mt-20 space-y-4">
        <h2 className="text-xl font-bold text-ink">Traffic</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="From visit to purchase" subtitle="How many people reached each step">
            <Funnel steps={funnel} />
          </Card>
          <Card title="Where visitors came from" subtitle={scope === "admin" ? "First page of each visit" : "Visits to your store's pages"}>
            <BarList rows={t.sources.map((d) => ({ name: SOURCE_LABEL[d.name] ?? d.name, value: Number(d.visits) }))} format={num} valueLabel="Visits" />
          </Card>
          <Card title="Devices" subtitle="Visitors">
            <BarList rows={t.devices.map((d) => ({ name: cap(d.name), value: Number(d.visits) }))} format={num} colorOf={() => SERIES[0]} valueLabel="Visitors" />
          </Card>
          <Card title="Countries" subtitle="Visitors">
            <BarList rows={t.countries.map((d) => ({ name: COUNTRY_NAME(d.name), value: Number(d.visits) }))} format={num} valueLabel="Visitors" />
          </Card>
          <Card title="Busiest hours" subtitle="Page views by hour of day (Ethiopian time)">
            <Columns rows={t.hours.map((h) => ({ x: `${String(h.hour).padStart(2, "0")}h`, y: Number(h.visits) }))} format={(n) => num(n)} label="Page views" />
          </Card>
          <Card title="Kinds of pages viewed" subtitle="Page views">
            <BarList rows={t.kinds.map((d) => ({ name: KIND_LABEL[d.name] ?? cap(d.name), value: Number(d.visits) }))} format={num} valueLabel="Views" />
          </Card>
          <Card title="Most viewed pages" subtitle="Hover a row for visitors">
            <BarList rows={t.pages.map((d) => ({ name: d.path, value: Number(d.views), href: d.path, note: `${d.visitors} visitors` }))} format={num} showShare={false} valueLabel="Views" />
          </Card>
        </div>
      </section>

      {/* SELLER: PRODUCTS */}
      {scope === "seller" && report.listings && (
        <section id="products" className="scroll-mt-20 space-y-4">
          <h2 className="text-xl font-bold text-ink">Your products</h2>
          <Card title="Every listing" subtitle="Views, visitors, orders and sales in this period · conversion = orders ÷ visitors">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-cream text-xs text-slate-600">
                  <tr>{["Listing", "Status", "Views", "Visitors", "Orders", "Sales", "Conversion", "In carts", "Rating"].map((h) => <th key={h} className="px-2 py-2 text-start font-semibold">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-brand-50">
                  {report.listings.length === 0 && <tr><td colSpan={9} className="p-4 text-center text-slate-500">No listings yet.</td></tr>}
                  {report.listings.map((l) => (
                    <tr key={l.id}>
                      <td className="max-w-56 truncate px-2 py-2">{storeSlug && l.status === "active" ? <a href={`/store/${storeSlug}/${l.slug}`} className="text-ink hover:underline">{l.title}</a> : l.title}</td>
                      <td className="px-2 py-2 capitalize text-slate-600">{l.status}</td>
                      <td className="px-2 py-2 tabular-nums">{num(l.views)}</td>
                      <td className="px-2 py-2 tabular-nums">{num(l.visitors)}</td>
                      <td className="px-2 py-2 tabular-nums">{num(l.orders)}</td>
                      <td className="px-2 py-2 tabular-nums">{birr(l.gmv, true)}</td>
                      <td className="px-2 py-2 tabular-nums">{l.visitors ? pct((100 * l.orders) / l.visitors) : "—"}</td>
                      <td className="px-2 py-2 tabular-nums">{num(l.in_carts)}</td>
                      <td className="px-2 py-2">{l.rating ? `★ ${l.rating} (${l.review_count})` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          {report.reviews && (
            <Card title="Reviews in this period" subtitle={report.reviews.count ? `${report.reviews.count} reviews · average ★ ${report.reviews.average}` : "No reviews in this period"}>
              <Columns rows={report.reviews.stars.map((r) => ({ x: `${r.stars}★`, y: Number(r.count) }))} format={num} height={120} label="Reviews" />
            </Card>
          )}
        </section>
      )}

      {/* ADMIN: MARKETPLACE */}
      {scope === "admin" && m && (
        <section id="marketplace" className="scroll-mt-20 space-y-4">
          <h2 className="text-xl font-bold text-ink">Marketplace</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="All users" value={num(m.users.total)} hint="Total accounts" />
            <StatTile label="Sellers" value={num(m.users.sellers)} hint="People with a store" />
            <StatTile label="Active stores" value={num(m.stores.active)} hint={`${pct(m.stores.active ? (100 * m.stores.verified) / m.stores.active : null)} verified`} />
            <StatTile label="Stores that sold" value={num(m.stores.selling)} hint={`${pct(m.stores.active ? (100 * m.stores.selling) / m.stores.active : null)} of active stores`} />
            <StatTile label="Active buyers" value={num(m.users.active_buyers)} hint="Placed an order in this period" />
            <StatTile label="Reviews" value={num(m.reviews.count)} hint={m.reviews.average ? `Average ★ ${m.reviews.average}` : "No reviews"} />
            <StatTile label="Disputes opened" value={num(m.support.disputes_opened)} hint={`${m.support.disputes_resolved} resolved`} />
            <StatTile label="Support tickets" value={num(m.support.tickets_opened)} hint={`${m.support.tickets_closed} closed`} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Active listings by department">
              <BarList rows={m.listings_by_department.map((d) => ({ name: DEPT_LABEL[d.name] ?? d.name, value: Number(d.count) }))} format={num} colorOf={(n) => DEPT_COLOR[n] ?? SERIES[0]} valueLabel="Listings" />
            </Card>
            <Card title="All listings by status">
              <BarList rows={m.listings_by_status.map((d) => ({ name: cap(d.name), value: Number(d.count) }))} format={num} valueLabel="Listings" />
            </Card>
            <Card title="Stores by city">
              <BarList rows={m.store_cities.map((d) => ({ name: d.name, value: Number(d.count) }))} format={num} valueLabel="Stores" />
            </Card>
            <Card title="Review stars" subtitle="Reviews written in this period">
              <Columns rows={m.reviews.stars.map((r) => ({ x: `${r.stars}★`, y: Number(r.count) }))} format={num} height={120} label="Reviews" />
            </Card>
            <Card title="Courier deliveries" subtitle={`${m.delivery.couriers_approved} approved couriers${m.delivery.avg_hours !== null ? ` · ${m.delivery.avg_hours} h average to deliver` : ""}${m.delivery.fees !== null ? ` · ${birr(m.delivery.fees, true)} delivery fees` : ""}`}>
              <BarList rows={m.delivery.by_status.map((d) => ({ name: cap(d.name), value: Number(d.count) }))} format={num} valueLabel="Deliveries" empty="No courier deliveries in this period." />
            </Card>
            <Card title="Invite points" subtitle={`${num(m.referrals.points_awarded)} points awarded · ${m.referrals.withdrawals} withdrawal requests${m.referrals.withdrawn !== null ? ` · ${birr(m.referrals.withdrawn, true)} paid out` : ""}`}>
              <BarList rows={m.referrals.by_kind.map((d) => ({ name: cap(d.name), value: Number(d.points) }))} format={num} valueLabel="Points" empty="No points awarded in this period." />
            </Card>
            <Card title="Support ticket topics">
              <BarList rows={m.support.ticket_categories.map((d) => ({ name: cap(d.name), value: Number(d.count) }))} format={num} valueLabel="Tickets" empty="No tickets in this period." />
            </Card>
            <Card title="Sponsored listings" subtitle={`${m.promotions.active} running now · ${m.promotions.paid} paid in this period${m.promotions.revenue !== null ? ` · ${birr(m.promotions.revenue, true)} earned` : ""}`}>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div><p className="text-2xl font-semibold text-ink">{num(m.promotions.impressions, true)}</p><p className="text-xs text-slate-500">Times shown</p></div>
                <div><p className="text-2xl font-semibold text-ink">{num(m.promotions.clicks, true)}</p><p className="text-xs text-slate-500">Clicks</p></div>
                <div><p className="text-2xl font-semibold text-ink">{pct(m.promotions.impressions ? (100 * m.promotions.clicks) / m.promotions.impressions : null)}</p><p className="text-xs text-slate-500">Click rate</p></div>
              </div>
            </Card>
            <Card title="Top searches" subtitle="All time">
              <BarList rows={m.search.top.map((d) => ({ name: d.name, value: Number(d.count) }))} format={num} valueLabel="Searches" empty="No searches yet." />
            </Card>
            <Card title="Searches with no results" subtitle={`All time · ${pct(m.search.zero_share)} of all searches found nothing`}>
              <BarList rows={m.search.zero.map((d) => ({ name: d.name, value: Number(d.count) }))} format={num} valueLabel="Searches" empty="None. 🎉" />
            </Card>
          </div>
        </section>
      )}

      <p className="text-xs text-slate-500">
        Visits are counted by Marzeneb itself: no cookies, no IP addresses stored, robots and people who ask not to be tracked are left out.
        A "visitor" is one device on one day. Sales count paid orders (not cancelled); money is in Ethiopian birr.
      </p>
    </div>
  );
}
