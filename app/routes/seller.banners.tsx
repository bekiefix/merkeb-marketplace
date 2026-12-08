import { useState } from "react";
import { data, Form, redirect, useNavigation, useSubmit } from "react-router";
import type { Route } from "./+types/seller.banners";
import { SiteHeader } from "../components/SiteHeader";
import { PhotoCropper } from "../components/PhotoCropper";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { profileImageUrl, removeProfileFiles, uploadProfilePhoto } from "../modules/profiles/photos.server";
import { methodName } from "../modules/payments/settings";
import { formatMoney } from "../lib/money";
import { formatDateTime } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Home page banner ads — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type Banner = {
  id: string; image_path: string; link_path: string; days: number; price_minor: number; status: string;
  pay_reference: string | null; pay_reported_at: string | null; paid_at: string | null; approved_at: string | null;
  review_note: string | null; starts_at: string | null; ends_at: string | null; created_at: string;
};
type Account = { method: string; provider_name: string | null; account_name: string; account_number: string };
const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/seller/banners", { headers });
  const store = await requireMyStore(supabase, user.id, headers);
  const [{ data: settings }, { data: listings }, { data: banners }, { data: accounts }] = await Promise.all([
    supabase.from("banner_settings").select("enabled, price_per_day_minor, max_days").maybeSingle(),
    supabase.from("listings").select("slug, title").eq("store_id", store.id).eq("status", "active").order("title").limit(300),
    supabase.from("banner_ads").select("*").eq("owner_id", user.id).order("created_at", { ascending: false }).limit(50),
    supabase.from("marzeneb_payment_accounts").select("method, provider_name, account_name, account_number").order("created_at"),
  ]);
  return data(
    {
      headerUser,
      store: { slug: store.slug as string, name: store.name as string },
      settings: (settings as { enabled: boolean; price_per_day_minor: number; max_days: number } | null) ?? { enabled: false, price_per_day_minor: 0, max_days: 0 },
      listings: (listings as { slug: string; title: string }[] | null) ?? [],
      banners: ((banners as Banner[] | null) ?? []).map((b) => ({ ...b, url: profileImageUrl(b.image_path) })),
      accounts: (accounts as Account[] | null) ?? [],
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

function errorText(m: string) {
  if (m.includes("INVALID_LINK")) return "Choose your store or one of your active listings.";
  if (m.includes("INVALID_DAYS")) return "Choose a number of days within the allowed range.";
  if (m.includes("TOO_MANY")) return "You already have 3 banners waiting. Pay for or cancel one first.";
  if (m.includes("BANNERS_OFF")) return "Banner ads are paused by Marzeneb right now.";
  if (m.includes("REFERENCE_REQUIRED")) return "Enter the account you paid to and the transaction number.";
  if (m.includes("STORE_NOT_FOUND")) return "Your store must be active to buy a banner.";
  return "This can't be done now. Reload the page and try again.";
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers, user } = await requireUser(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const fail = (m: string) => data({ error: m, ok: null as string | null }, { status: 400, headers });
  const ok = (m: string) => data({ error: null as string | null, ok: m }, { headers });

  if (intent === "create") {
    const up = await uploadProfilePhoto(supabase, user.id, form.get("image"), "banners");
    if (!up.path) return fail(up.error ?? "Choose and position a picture first.");
    const { error } = await supabase.rpc("seller_create_banner", {
      new_image_path: up.path, new_link_path: String(form.get("link") ?? ""), new_days: Number(form.get("days") ?? 0),
    });
    if (error) {
      await removeProfileFiles(supabase, [up.path]);
      return fail(errorText(error.message));
    }
    return ok("Banner created. Pay below, then a Marzeneb designer checks the picture. It starts when both are done.");
  }
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) return fail("Not found.");
  if (intent === "report") {
    const { error } = await supabase.rpc("seller_report_banner_payment", {
      target: id, method: String(form.get("method") ?? ""), reference: String(form.get("reference") ?? ""),
    });
    return error ? fail(errorText(error.message)) : ok("Thanks! Marzeneb will check your payment. You'll get a notification.");
  }
  if (intent === "cancel") {
    const { data: path, error } = await supabase.rpc("seller_cancel_banner", { target: id });
    if (error) return fail(errorText(error.message));
    await removeProfileFiles(supabase, [path as string]);
    return ok("Banner cancelled.");
  }
  return fail("Unknown action.");
}

const STATUS: Record<string, [string, string]> = {
  pending: ["Waiting", "bg-gold-100 text-gold-900"],
  active: ["Live", "bg-green-100 text-green-800"],
  ended: ["Ended", "bg-slate-100 text-slate-700"],
  rejected: ["Not approved", "bg-red-100 text-red-800"],
  cancelled: ["Cancelled", "bg-slate-100 text-slate-700"],
};
const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

export default function SellerBanners({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, store, settings, listings, banners, accounts } = loaderData;
  const busy = useNavigation().state === "submitting";
  const submit = useSubmit();
  const [blob, setBlob] = useState<Blob | null>(null);
  const [days, setDays] = useState(7);
  const price = (n: number) => formatMoney({ amountMinor: n, currency: "ETB" });

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <a href="/seller" className="text-sm font-semibold text-brand-700">← Seller dashboard</a>
        <h1 className="mt-2 text-3xl font-bold text-ink">📣 Home page banner ads</h1>
        <p className="mt-2 max-w-3xl text-slate-600">
          Your wide picture appears in the big slideshow at the top of the Marzeneb home page, marked “Sponsored”, and opens your store or a listing.
          Price: <strong>{price(settings.price_per_day_minor)} per day</strong>. It starts when Marzeneb has received your payment <em>and</em> a designer has approved the picture.
        </p>

        {actionData?.error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.error}</p>}
        {actionData?.ok && <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ {actionData.ok}</p>}

        {!settings.enabled ? (
          <p className="mt-6 rounded-xl bg-slate-100 p-4 text-sm">Banner ads are paused right now. Please check back later.</p>
        ) : (
          <form className="mt-6 space-y-4 rounded-2xl bg-white p-6 ring-1 ring-brand-100"
            onSubmit={(e) => {
              e.preventDefault();
              if (!blob) return;
              const fd = new FormData(e.currentTarget);
              fd.set("intent", "create");
              fd.set("image", new File([blob], `banner.${blob.type === "image/webp" ? "webp" : "jpg"}`, { type: blob.type }));
              submit(fd, { method: "post", encType: "multipart/form-data" });
            }}>
            <h2 className="text-lg font-bold text-ink">New banner</h2>
            <PhotoCropper label="Banner picture (wide, 3 : 1)" shape="wide" currentUrl={null} onChange={setBlob} />
            <p className="text-xs text-slate-500">
              Rules: a real offer from your store, readable text, no other brands' logos, nothing misleading. Keep words in the middle — phones show the middle bigger.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-semibold text-ink">Opens
                <select name="link" className={field} defaultValue={`/store/${store.slug}`}>
                  <option value={`/store/${store.slug}`}>My store — {store.name}</option>
                  {listings.map((l) => <option key={l.slug} value={`/store/${store.slug}/${l.slug}`}>{l.title}</option>)}
                </select>
              </label>
              <label className="text-sm font-semibold text-ink">Days ({settings.max_days} at most)
                <input name="days" type="number" min={1} max={settings.max_days} value={days} onChange={(e) => setDays(Number(e.target.value))} className={field} />
              </label>
            </div>
            <p className="text-sm">Total: <strong>{price(settings.price_per_day_minor * Math.max(0, Math.min(days || 0, settings.max_days)))}</strong></p>
            <button disabled={busy || !blob} className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-50">
              {busy ? "Saving…" : "Create banner"}
            </button>
          </form>
        )}

        <h2 className="mt-10 text-xl font-bold text-ink">My banners</h2>
        {banners.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">None yet.</p>
        ) : (
          <ul className="mt-3 space-y-4">
            {banners.map((b) => {
              const [label, cls] = STATUS[b.status] ?? [b.status, "bg-slate-100"];
              const waitingPay = b.status === "pending" && !b.paid_at;
              return (
                <li key={b.id} className="grid gap-4 rounded-2xl bg-white p-4 ring-1 ring-brand-100 md:grid-cols-[18rem_1fr]">
                  {b.url && <img src={b.url} alt="" className="aspect-[3/1] w-full rounded-lg object-cover" />}
                  <div className="space-y-2 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{label}</span>
                      <span>{b.days} days · {price(b.price_minor)}</span>
                      <span className="font-mono text-xs text-slate-500">{b.link_path}</span>
                    </p>
                    {b.status === "pending" && (
                      <p className="text-slate-600">
                        Payment: {b.paid_at ? "✅ received" : b.pay_reported_at ? `⏳ checking (${b.pay_reference})` : "❌ not paid yet"} ·
                        Picture: {b.approved_at ? " ✅ approved" : " ⏳ waiting for review"}
                      </p>
                    )}
                    {b.status === "active" && b.ends_at && <p>Showing until {formatDateTime(b.ends_at)}.</p>}
                    {b.review_note && b.status === "rejected" && <p className="text-red-700">Reason: {b.review_note}</p>}
                    {waitingPay && !b.pay_reported_at && (
                      <div className="rounded-xl bg-cream p-3">
                        <p className="font-semibold">Pay {price(b.price_minor)} to one of Marzeneb's accounts:</p>
                        <ul className="mt-1 list-disc ps-5">
                          {accounts.map((a) => <li key={a.account_number}>{methodName(a.method)}{a.provider_name ? ` (${a.provider_name})` : ""}: <strong>{a.account_number}</strong> — {a.account_name}</li>)}
                        </ul>
                        <Form method="post" className="mt-2 flex flex-wrap items-end gap-2">
                          <input type="hidden" name="intent" value="report" />
                          <input type="hidden" name="id" value={b.id} />
                          <label className="text-xs">Paid to
                            <select name="method" required className={field}>
                              {accounts.map((a) => <option key={a.account_number} value={a.method}>{methodName(a.method)}</option>)}
                            </select>
                          </label>
                          <label className="text-xs">Transaction number
                            <input name="reference" required maxLength={80} className={field} />
                          </label>
                          <button className="rounded-full bg-gold-400 px-4 py-2 text-xs font-semibold text-ink">I've paid</button>
                        </Form>
                      </div>
                    )}
                    {waitingPay && (
                      <Form method="post">
                        <input type="hidden" name="intent" value="cancel" />
                        <input type="hidden" name="id" value={b.id} />
                        <button className="text-xs font-semibold text-red-700 hover:underline">Cancel this banner</button>
                      </Form>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
