import { data, redirect } from "react-router";
import type { Route } from "./+types/disputes";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser } from "../modules/auth/session.server";
import { DISPUTE_COLUMNS, type DisputeRow } from "../modules/disputes/disputes.server";
import { DISPUTE_STATUS } from "../modules/disputes/dispute-labels";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";
import { useLocale, useT, useTx } from "../i18n/useT";

export function meta({}: Route.MetaArgs) {
  return [{ title: "My disputes — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/disputes", { headers });
  const { data: store } = await supabase.from("stores").select("id").eq("owner_id", user.id).maybeSingle();
  const [{ data: asBuyer }, { data: asSeller }] = await Promise.all([
    supabase.from("disputes").select(DISPUTE_COLUMNS).eq("buyer_id", user.id).order("created_at", { ascending: false }).limit(100),
    store
      ? supabase.from("disputes").select(DISPUTE_COLUMNS).eq("store_id", store.id).order("created_at", { ascending: false }).limit(100)
      : Promise.resolve({ data: [] }),
  ]);
  return data(
    { headerUser, asBuyer: (asBuyer as unknown as DisputeRow[] | null) ?? [], asSeller: (asSeller as unknown as DisputeRow[] | null) ?? [], hasStore: Boolean(store) },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

function List({ rows, empty }: { rows: DisputeRow[]; empty: string }) {
  const t = useT();
  const tx = useTx();
  const locale = useLocale();
  if (rows.length === 0) return <p className="mt-3 rounded-2xl border border-dashed border-brand-200 bg-white p-6 text-center text-sm text-slate-600">{empty}</p>;
  return (
    <ul className="mt-3 divide-y divide-brand-50 overflow-hidden rounded-2xl bg-white ring-1 ring-brand-100">
      {rows.map((d) => {
        const st = DISPUTE_STATUS[d.status];
        return (
          <li key={d.id}>
            <a href={`/disputes/${d.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-cream">
              <span>
                <span className="font-semibold text-ink">{tx(`dreason.${d.reason}`)}</span>
                <span className="block text-xs text-slate-500">
                  {t("disp.row_meta", {
                    order: d.order_number,
                    store: d.store_name,
                    amount: formatMoney({ amountMinor: d.requested_refund_minor, currency: "ETB" }),
                    date: formatDateTime(d.created_at, locale),
                  })}
                </span>
              </span>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${st.className}`}>{tx(`dstatus.${d.status}`)}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export default function Disputes({ loaderData }: Route.ComponentProps) {
  const { headerUser, asBuyer, asSeller, hasStore } = loaderData;
  const t = useT();
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <h1 className="text-3xl font-bold text-ink">{t("disp.title")}</h1>
        <h2 className="mt-6 text-lg font-bold text-ink">{t("disp.as_buyer")}</h2>
        <List rows={asBuyer} empty={t("disp.empty_buyer")} />
        {hasStore && (
          <>
            <h2 className="mt-8 text-lg font-bold text-ink">{t("disp.about_store")}</h2>
            <List rows={asSeller} empty={t("disp.empty_store")} />
          </>
        )}
      </main>
    </div>
  );
}
