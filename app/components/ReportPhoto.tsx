import { useState } from "react";
import { useFetcher } from "react-router";
import { useT, useTx } from "../i18n/useT";

type Kind = "avatar" | "cover" | "store_logo" | "store_cover";
const REASONS = ["abuse", "spam", "scam", "prohibited_item", "other"] as const;

/** Small "Report picture" link that opens a reason picker. */
export function ReportPhoto({ kind, target, signedIn, className = "" }: { kind: Kind; target: string; signedIn: boolean; className?: string }) {
  const t = useT();
  const tx = useTx();
  const f = useFetcher<{ ok: boolean; key: string }>();
  const [open, setOpen] = useState(false);
  if (f.data?.ok) return <p role="status" className={`text-xs text-brand-800 ${className}`}>{tx(f.data.key)}</p>;
  if (!signedIn) return null;
  return (
    <div className={`text-xs ${className}`}>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="font-semibold text-slate-500 hover:text-red-700 hover:underline">🚩 {t("photo.report")}</button>
      ) : (
        <f.Form method="post" action="/photos/report" className="flex flex-wrap items-center gap-2 rounded-xl bg-white p-2 shadow ring-1 ring-brand-100" onSubmit={() => undefined}>
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="target" value={target} />
          <label className="sr-only" htmlFor={`rp-${kind}-${target}`}>{t("photo.report_why")}</label>
          <select id={`rp-${kind}-${target}`} name="reason" className="rounded-lg border border-brand-200 px-2 py-1">
            {REASONS.map((r) => <option key={r} value={r}>{tx(`photo.reason_${r}`)}</option>)}
          </select>
          <button className="rounded-full bg-red-700 px-3 py-1 font-semibold text-white">{t("photo.report_send")}</button>
          <button type="button" onClick={() => setOpen(false)} className="px-2 py-1 font-semibold text-slate-600">{t("photo.cancel")}</button>
          {f.data && !f.data.ok && <span className="w-full text-red-700">{tx(f.data.key)}</span>}
        </f.Form>
      )}
    </div>
  );
}
