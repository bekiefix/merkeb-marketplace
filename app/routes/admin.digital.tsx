import { data, Form } from "react-router";
import type { Route } from "./+types/admin.digital";
import { pingListing } from "../modules/seo/seo.server";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { publicImageUrl } from "../modules/catalog/images.server";
import { FILE_BUCKET } from "../modules/catalog/files.server";
import { formatBytes } from "../lib/format";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Digital product review — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Pending = Partial<{ title: string; description: string | null; category_id: number; price_minor: number; compare_at_price_minor: number | null; delivery_note: string | null; delivery_days: number | null }>;
type Item = {
  listing_id: string; store_name: string; store_slug: string; store_verified: boolean; kind: "new" | "changes";
  title: string; description: string | null; category_name: string; price_minor: number; compare_at_price_minor: number | null;
  delivery_note: string | null; delivery_days: number | null; status: string; created_at: string;
  pending: Pending; pending_category_name: string | null; review_note: string | null; submitted_at: string; sales: number;
  images: { id: string; path: string; thumb_path: string; approved: boolean }[];
  files: { id: string; file_name: string; size_bytes: number; mime_type: string; approved: boolean }[];
};
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const { data: rows } = await supabase.rpc("staff_digital_review_queue");
  const items = (rows as Item[] | null) ?? [];
  // Short-lived links so staff can open the files (storage rules allow staff)
  const fileIds = items.flatMap((i) => i.files.map((f) => f.id));
  const { data: paths } = fileIds.length ? await supabase.from("listing_files").select("id, path").in("id", fileIds) : { data: [] };
  const pathOf = Object.fromEntries(((paths as { id: string; path: string }[] | null) ?? []).map((p) => [p.id, p.path]));
  const signed = Object.fromEntries(
    await Promise.all(
      fileIds.filter((id) => pathOf[id]).map(async (id) => {
        const { data: s } = await supabase.storage.from(FILE_BUCKET).createSignedUrl(pathOf[id], 600);
        return [id, s?.signedUrl ?? null] as const;
      }),
    ),
  );
  return data(
    {
      headerUser, roles,
      items: items.map((i) => ({
        ...i,
        price_minor: Number(i.price_minor),
        compare_at_price_minor: i.compare_at_price_minor === null ? null : Number(i.compare_at_price_minor),
        sales: Number(i.sales),
        images: i.images.map((im) => ({ ...im, url: publicImageUrl(im.thumb_path), full: publicImageUrl(im.path) })),
        files: i.files.map((f) => ({ ...f, size: formatBytes(Number(f.size_bytes)), url: signed[f.id] ?? null })),
      })),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin", "moderator"]);
  const form = await request.formData();
  const id = String(form.get("id") ?? "");
  const intent = form.get("intent");
  if (!UUID.test(id)) return data({ ok: false, message: "Unknown listing." }, { status: 400, headers });
  if (intent === "approve") {
    const { error } = await supabase.rpc("staff_approve_digital", { target_listing: id });
    if (!error) await pingListing(request, supabase, id); // tell search engines
    return data(error ? { ok: false, message: adminErrorText(error.message) } : { ok: true, message: "Approved — it's live and the seller was notified." }, { headers });
  }
  if (intent === "reject") {
    const { data: gone, error } = await supabase.rpc("staff_reject_digital", { target_listing: id, reason: String(form.get("reason") ?? "").slice(0, 1000) });
    if (error) return data({ ok: false, message: adminErrorText(error.message) }, { status: 400, headers });
    // Remove the rejected photos and files from storage
    const byBucket = new Map<string, string[]>();
    for (const g of (gone as { bucket: string; path: string }[] | null) ?? []) byBucket.set(g.bucket, [...(byBucket.get(g.bucket) ?? []), g.path]);
    for (const [bucket, list] of byBucket) await supabase.storage.from(bucket).remove(list);
    return data({ ok: true, message: "Sent back to the seller with your reason." }, { headers });
  }
  return data({ ok: false, message: "Unknown action." }, { status: 400, headers });
}

export default function AdminDigital({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, items } = loaderData;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/digital" title="Digital product review">
        <p className="mt-2 max-w-3xl text-sm text-slate-600">
          Review the <strong>whole product</strong>: every detail below, every photo (click to enlarge) and <strong>open every file</strong>.
          Check it matches the title and description, the price is fair and honest, it isn't pirated or someone else's work,
          and it isn't harmful (no programs that could be malware). Approve to publish everything; send back with a reason otherwise.
          For a live product, the approved version stays on sale until you decide — changes highlighted in yellow.
        </p>
        {actionData?.message && (
          <p role={actionData.ok ? "status" : "alert"} className={`mt-4 rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>
        )}
        {items.length === 0 && <p className="mt-6 rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center text-sm text-slate-500">Nothing to review. 🎉</p>}
        <div className="mt-4 space-y-4">
          {items.map((i) => (
            <article key={i.listing_id} className="rounded-2xl border border-brand-100 bg-white p-5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-3 py-1 text-xs font-bold ${i.kind === "new" ? "bg-gold-100 text-gold-900" : "bg-brand-50 text-brand-800"}`}>
                  {i.kind === "new" ? "New product" : "Changes to a live product"}
                </span>
                <span className="text-slate-500">{i.store_name} · {formatMoney({ amountMinor: i.price_minor, currency: "ETB" })} · sent {formatDateTime(i.submitted_at)}</span>
              </div>

              {(() => {
                const money = (m: number | null | undefined) => (m === null || m === undefined ? "—" : formatMoney({ amountMinor: Number(m), currency: "ETB" }));
                const p = i.pending;
                const rows: [string, string, string | null][] = [
                  ["Title", i.title, "title" in p ? (p.title ?? "") : null],
                  ["Category", i.category_name, "category_id" in p ? (i.pending_category_name ?? "?") : null],
                  ["Price", money(i.price_minor), "price_minor" in p ? money(p.price_minor) : null],
                  ["“Was” price", money(i.compare_at_price_minor), "compare_at_price_minor" in p ? money(p.compare_at_price_minor) : null],
                  ["Delivery note", i.delivery_note ?? "—", "delivery_note" in p ? (p.delivery_note ?? "—") : null],
                  ["Delivery time", i.delivery_days ? `${i.delivery_days} days` : "—", "delivery_days" in p ? (p.delivery_days ? `${p.delivery_days} days` : "—") : null],
                ];
                const changed = rows.some((r) => r[2] !== null) || "description" in p;
                return (
                  <div className="mt-3 space-y-3">
                    <table className="w-full text-left">
                      <thead className="text-xs uppercase text-slate-500">
                        <tr><th className="py-1 pe-3">Detail</th><th className="py-1 pe-3">{i.kind === "new" ? "Submitted" : "Live now"}</th>{changed && <th className="py-1">Proposed</th>}</tr>
                      </thead>
                      <tbody className="divide-y divide-brand-50">
                        {rows.map(([label, now, next]) => (
                          <tr key={label} className={next !== null ? "bg-gold-50" : ""}>
                            <td className="py-1.5 pe-3 text-slate-500">{label}</td>
                            <td className={`py-1.5 pe-3 ${next !== null ? "text-slate-500 line-through" : "font-medium text-ink"}`}>{now}</td>
                            {changed && <td className="py-1.5 font-semibold text-ink">{next ?? ""}</td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-xl bg-slate-50 p-3">
                        <p className="text-xs font-semibold uppercase text-slate-500">Description {i.kind === "new" ? "" : "(live now)"}</p>
                        <p className="mt-1 whitespace-pre-line text-slate-700">{i.description || <em className="text-red-700">No description</em>}</p>
                      </div>
                      {"description" in p && (
                        <div className="rounded-xl bg-gold-50 p-3">
                          <p className="text-xs font-semibold uppercase text-gold-800">Description (proposed)</p>
                          <p className="mt-1 whitespace-pre-line text-slate-700">{p.description || <em className="text-red-700">Empty</em>}</p>
                        </div>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      Store: <a href={`/store/${i.store_slug}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 hover:underline">{i.store_name}</a>
                      {i.store_verified ? " ✓ verified" : " (not verified)"} · created {formatDateTime(i.created_at)} · {i.sales} sold · now {i.status}
                      {i.review_note && <> · last note: “{i.review_note}”</>}
                    </p>
                  </div>
                );
              })()}

              {i.images.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {i.images.map((im) => (
                    <a key={im.id} href={im.full} target="_blank" rel="noopener noreferrer" className={`relative block rounded-xl ring-2 ${im.approved ? "ring-transparent" : "ring-gold-400"}`}>
                      <img src={im.url} alt="" className="h-28 w-28 rounded-xl object-cover" />
                      {!im.approved && <span className="absolute bottom-1 start-1 rounded bg-gold-400 px-1 text-[10px] font-bold text-ink">NEW</span>}
                    </a>
                  ))}
                </div>
              )}
              <ul className="mt-3 space-y-1">
                {i.files.length === 0 && <li className="text-red-700">⚠️ No file uploaded yet.</li>}
                {i.files.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-2">
                    <span>📄 {f.file_name} <span className="text-xs text-slate-500">({f.size}, {f.mime_type})</span></span>
                    {!f.approved && <span className="rounded bg-gold-400 px-1 text-[10px] font-bold text-ink">NEW</span>}
                    {f.url && <a href={f.url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-brand-700 hover:underline">Open (10-minute link) ↗</a>}
                  </li>
                ))}
              </ul>

              <div className="mt-4 flex flex-wrap gap-2">
                <Form method="post" onSubmit={(e) => { if (!confirm(i.files.length === 0 ? "This product has NO file. Approve anyway?" : "Did you check every detail, photo and file? Approve and publish?")) e.preventDefault(); }}>
                  <input type="hidden" name="id" value={i.listing_id} />
                  <button name="intent" value="approve" className="rounded-full bg-brand-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-600">✅ Approve</button>
                </Form>
                <ReasonAction intent="reject" id={i.listing_id} label="Send back" danger placeholder="What must the seller change? (sent to them)" />
              </div>
            </article>
          ))}
        </div>
      </AdminShell>
    </div>
  );
}

export function ErrorBoundary() {
  return <div className="p-10 text-center"><h1 className="text-2xl font-bold">Page not found</h1><a href="/" className="mt-4 inline-block text-brand-700">← Home</a></div>;
}
