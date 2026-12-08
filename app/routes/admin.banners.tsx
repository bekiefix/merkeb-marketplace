import { data, Form } from "react-router";
import type { Route } from "./+types/admin.banners";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell, ReasonAction } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { profileImageUrl } from "../modules/profiles/photos.server";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Banner ads — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

type Row = {
  id: string; image_path: string; link_path: string; days: number; price_minor: number; status: string;
  pay_method: string | null; pay_reference: string | null; pay_reported_at: string | null; paid_at: string | null;
  approved_at: string | null; review_note: string | null; ends_at: string | null; created_at: string;
  stores: { name: string; slug: string } | null;
};

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin", "moderator", "designer"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const [{ data: rows }, { data: settings }] = await Promise.all([
    supabase.from("banner_ads").select("*, stores(name, slug)").in("status", ["pending", "active"]).order("created_at").limit(200),
    supabase.from("banner_settings").select("*").maybeSingle(),
  ]);
  return data(
    {
      headerUser, roles,
      banners: ((rows as Row[] | null) ?? []).map((r) => ({ ...r, url: profileImageUrl(r.image_path) })),
      settings: settings as { enabled: boolean; price_per_day_minor: number; max_days: number; max_live: number } | null,
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { headers } = await requireStaff(request, ["admin", "moderator", "designer"]);
  const { supabase } = await getHeaderUser(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const id = String(form.get("id") ?? "");
  const reason = String(form.get("reason") ?? "");
  let error: { message: string } | null = null;

  if (intent === "approve" || intent === "reject") {
    ({ error } = await supabase.rpc("staff_review_banner", { target: id, approve: intent === "approve", reason }));
  } else if (intent === "paid") {
    ({ error } = await supabase.rpc("admin_confirm_banner_payment", { target: id, reason }));
  } else if (intent === "settings") {
    ({ error } = await supabase.rpc("admin_update_banner_settings", {
      is_enabled: form.get("enabled") === "on",
      price_per_day: Math.round(Number(form.get("price") ?? 0) * 100),
      max_days_allowed: Number(form.get("max_days") ?? 30),
      max_live_banners: Number(form.get("max_live") ?? 6),
      reason,
    }));
    if (error?.message.includes("INVALID_SETTING")) return data({ error: "Price 0–1,000,000 ETB, 1–365 days, 1–20 live banners.", ok: null }, { status: 400, headers });
  }
  if (error) return data({ error: error.message.includes("NOT_NOW") ? "Already handled by someone else — reload." : adminErrorText(error.message), ok: null }, { status: 400, headers });
  return data({ error: null, ok: "Saved." }, { headers });
}

export default function AdminBanners({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, banners, settings } = loaderData;
  const isAdmin = roles.includes("admin");
  const pending = banners.filter((b) => b.status === "pending");
  const live = banners.filter((b) => b.status === "active");
  const price = (n: number) => formatMoney({ amountMinor: n, currency: "ETB" });

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/banners" title="Home page banner ads">
        <p className="mt-2 max-w-3xl text-slate-600">
          Sellers buy a place in the home page slideshow. A banner goes live when an <strong>admin</strong> has confirmed the payment and a
          <strong> designer or moderator</strong> has approved the picture (honest, readable, links to their own store).
        </p>
        {actionData?.error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.error}</p>}
        {actionData?.ok && <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ {actionData.ok}</p>}

        <h2 className="mt-8 text-xl font-bold text-ink">Waiting ({pending.length})</h2>
        {pending.length === 0 && <p className="mt-2 text-sm text-slate-500">Nothing to do. 🎉</p>}
        <ul className="mt-3 space-y-4">
          {pending.map((b) => (
            <li key={b.id} className="grid gap-4 rounded-2xl bg-white p-4 ring-1 ring-brand-100 lg:grid-cols-[24rem_1fr]">
              {b.url && <img src={b.url} alt={`Banner from ${b.stores?.name ?? "a store"}`} className="aspect-[3/1] w-full rounded-lg object-cover" />}
              <div className="space-y-2 text-sm">
                <p className="font-semibold text-ink">{b.stores?.name} · {b.days} days · {price(b.price_minor)}</p>
                <p>Opens <a href={b.link_path} target="_blank" rel="noreferrer" className="font-mono text-brand-700 underline">{b.link_path}</a> · created {formatDateTime(b.created_at)}</p>
                <p>
                  Payment: {b.paid_at ? "✅ confirmed" : b.pay_reported_at ? <>⏳ seller says paid by <strong>{b.pay_method}</strong>, ref <strong className="font-mono">{b.pay_reference}</strong> — check it</> : "❌ not paid yet"}
                  <br />
                  Picture: {b.approved_at ? "✅ approved" : "⏳ needs review"}
                </p>
                <div className="flex flex-wrap gap-2">
                  {!b.approved_at && <ReasonAction intent="approve" id={b.id} label="Approve picture" placeholder="Note (e.g. Clear and honest)" />}
                  {!b.approved_at && <ReasonAction intent="reject" id={b.id} label="Reject" danger placeholder="Reason shown to the seller" />}
                  {isAdmin && !b.paid_at && b.pay_reported_at && <ReasonAction intent="paid" id={b.id} label="Payment received" placeholder="Where you checked (e.g. telebirr statement)" />}
                </div>
              </div>
            </li>
          ))}
        </ul>

        <h2 className="mt-10 text-xl font-bold text-ink">Live now ({live.length})</h2>
        <ul className="mt-3 grid gap-4 sm:grid-cols-2">
          {live.map((b) => (
            <li key={b.id} className="rounded-2xl bg-white p-3 ring-1 ring-brand-100 text-sm">
              {b.url && <img src={b.url} alt="" className="aspect-[3/1] w-full rounded-lg object-cover" />}
              <p className="mt-2">{b.stores?.name} · until {b.ends_at ? formatDateTime(b.ends_at) : "—"}</p>
            </li>
          ))}
        </ul>

        {isAdmin && settings && (
          <Form method="post" className="mt-10 max-w-xl space-y-3 rounded-2xl bg-white p-5 ring-1 ring-brand-100">
            <input type="hidden" name="intent" value="settings" />
            <h2 className="text-xl font-bold text-ink">Settings</h2>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={settings.enabled} className="accent-brand-700" /> Sellers can buy banners</label>
            <div className="grid gap-3 sm:grid-cols-3 text-sm">
              <label>Price per day (ETB)<input name="price" type="number" min={0} step="0.01" defaultValue={settings.price_per_day_minor / 100} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" /></label>
              <label>Most days<input name="max_days" type="number" min={1} max={365} defaultValue={settings.max_days} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" /></label>
              <label>Live at once<input name="max_live" type="number" min={1} max={20} defaultValue={settings.max_live} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" /></label>
            </div>
            <input name="reason" required minLength={5} placeholder="Reason (audit log)" className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            <button className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white">Save settings</button>
          </Form>
        )}
      </AdminShell>
    </div>
  );
}
