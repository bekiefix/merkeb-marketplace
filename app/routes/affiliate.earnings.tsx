import { data, redirect } from "react-router";
import type { Route } from "./+types/affiliate.earnings";
import { getHeaderUser } from "../modules/auth/session.server";
import { getMyAffiliate } from "../modules/affiliates/affiliates.server";
import { rateLabel, STATE_LABEL } from "../modules/affiliates/affiliates";
import { formatMoney } from "../lib/money";
import { DashHeader, MetricCards, Panel } from "../components/DashboardWidgets";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Affiliate earnings — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type Row = {
  id: string; created_at: string; title: string; store_name: string; order_number: string; base_minor: number;
  rate_kind: string; rate_value: number; amount_minor: number; state: string; paid_at: string | null; payout_reference: string | null;
};

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/affiliate/earnings", { headers });
  const me = await getMyAffiliate(supabase, user.id);
  if (!me) throw redirect("/affiliate", { headers });
  const { data: rows } = await supabase.rpc("affiliate_my_commissions", { how_many: 500 });
  return data({ me, rows: (rows as Row[] | null) ?? [] }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

const birr = (m: number) => formatMoney({ amountMinor: Number(m), currency: "ETB" });
const TONE: Record<string, string> = {
  waiting: "bg-amber-50 text-amber-800", payable: "bg-green-50 text-green-800", paid: "bg-brand-50 text-brand-800", cancelled: "bg-slate-100 text-slate-500",
};

export default function AffiliateEarnings({ loaderData }: Route.ComponentProps) {
  const { me, rows } = loaderData;
  const sum = (s: string) => rows.filter((r) => r.state === s).reduce((a, r) => a + Number(r.amount_minor), 0);
  return (
    <div className="space-y-6">
      <DashHeader title="💰 Earnings" subtitle="Commission waits until the buyer's order is completed with no refund or open dispute. Then Marzeneb pays you." />
      <MetricCards items={[
        { label: "Ready to be paid", value: birr(sum("payable")), icon: "💸", tone: "green" },
        { label: "Waiting", value: birr(sum("waiting")), icon: "⏳", tone: "gold" },
        { label: "Paid to you", value: birr(sum("paid")), icon: "✅", tone: "brand" },
        { label: "Cancelled", value: birr(sum("cancelled")), icon: "↩️", tone: "red" },
      ]} />
      <Panel title="Payout account">
        <p className="mt-2 text-sm text-slate-600">
          {me.payout_method === "bank" ? me.payout_provider_name : me.payout_method} · {me.payout_account_name} · {me.payout_account_number}
          <a href="/affiliate/profile" className="ms-3 font-semibold text-brand-700 underline">Change</a>
        </p>
      </Panel>
      <Panel title={`Sales (${rows.length})`}>
        {rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No sales yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-start text-xs uppercase text-slate-500">
                <tr><th className="py-2 text-start">Date</th><th className="text-start">Product</th><th className="text-start">Rate</th><th className="text-end">Commission</th><th className="text-start ps-4">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 text-slate-500">{new Date(r.created_at).toLocaleDateString("en-GB")}</td>
                    <td><b>{r.title}</b><br /><span className="text-xs text-slate-500">{r.store_name} · {r.order_number}</span></td>
                    <td className="text-slate-600">{rateLabel(r.rate_kind, Number(r.rate_value))}<br /><span className="text-xs text-slate-400">of {birr(r.base_minor)}</span></td>
                    <td className="text-end font-bold">{birr(r.amount_minor)}</td>
                    <td className="ps-4">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[r.state] ?? ""}`}>{STATE_LABEL[r.state] ?? r.state}</span>
                      {r.payout_reference && <span className="block text-xs text-slate-500">Ref: {r.payout_reference}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
