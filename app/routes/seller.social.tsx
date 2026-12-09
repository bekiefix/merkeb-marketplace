import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.social";
import { SocialLinks } from "../components/SocialLinks";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { getSocialLinks } from "../modules/stores/social.server";
import { NETWORKS, displayHandle, normalizeHandle, type Network } from "../modules/stores/social";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Social media links — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/seller/social", { headers });
  const store = await requireMyStore(supabase, user.id, headers);
  const links = (await getSocialLinks(supabase, [store.id as string]))[store.id as string] ?? [];
  return data(
    { headerUser, store: { name: store.name as string, slug: store.slug as string }, links },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const links: Partial<Record<Network, string>> = {};
  const bad: string[] = [];
  const values: Record<string, string> = {};
  for (const n of NETWORKS) {
    const typed = String(form.get(n.id) ?? "").slice(0, 300);
    values[n.id] = typed;
    const clean = normalizeHandle(n.id, typed);
    if (clean === null) bad.push(n.name);
    else if (clean) links[n.id] = clean;
  }
  if (bad.length) {
    return data({ error: `Please check: ${bad.join(", ")}. Use the username or paste your profile link.`, ok: null as string | null, values }, { status: 400, headers });
  }
  const { error } = await supabase.rpc("seller_set_social_links", { links });
  if (error) {
    const which = /INVALID_([A-Z]+)/.exec(error.message)?.[1];
    const msg = which ? `Please check your ${which.toLowerCase()} link.`
      : error.message.includes("STORE_NOT_FOUND") ? "Your store must be active to add links." : "Could not save. Please try again.";
    return data({ error: msg, ok: null, values }, { status: 400, headers });
  }
  return data({ error: null, ok: "Saved. Buyers see these on your store page, your listings, your profile and your videos.", values: null }, { headers });
}

export default function SellerSocial({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, store, links } = loaderData;
  const busy = useNavigation().state === "submitting";
  const current = Object.fromEntries(links.map((l) => [l.network, l.network === "whatsapp" ? displayHandle(l.network, l.handle) : l.handle]));

  return (
    <div className="flex flex-col">
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
        <a href="/seller" className="text-sm font-semibold text-brand-700">← Seller dashboard</a>
        <h1 className="mt-2 text-3xl font-bold text-ink">🔗 Social media links</h1>
        <p className="mt-2 text-slate-600">
          Add the accounts where buyers can follow you. Type your username or paste your profile link — leave a box empty to hide it.
          Buyers see them on your store page, under your listings, on your profile and on your videos. They open in a new tab, so Marzeneb stays open.
        </p>
        {actionData?.error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.error}</p>}
        {actionData?.ok && <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">✅ {actionData.ok}</p>}

        <Form method="post" className="mt-6 space-y-4 rounded-2xl bg-white p-6 ring-1 ring-brand-100">
          {NETWORKS.map((n) => (
            <div key={n.id} className="grid items-start gap-2 sm:grid-cols-[10rem_1fr]">
              <label htmlFor={`s-${n.id}`} className="flex items-center gap-2 pt-2 text-sm font-semibold text-ink">
                <span aria-hidden="true" className={`flex h-7 w-7 items-center justify-center rounded-full text-sm ${n.color}`}>{n.icon}</span>
                {n.name}
              </label>
              <div>
                <input id={`s-${n.id}`} name={n.id} dir="ltr" maxLength={300} placeholder={n.placeholder}
                  defaultValue={actionData?.values?.[n.id] ?? current[n.id] ?? ""}
                  inputMode={n.id === "whatsapp" ? "tel" : n.id === "website" ? "url" : "text"}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                <p className="mt-0.5 text-xs text-slate-500">{n.help}</p>
              </div>
            </div>
          ))}
          <p className="text-xs text-slate-500">Only add your own accounts. Links to scams or other people's accounts are removed and can get the store suspended.</p>
          <button disabled={busy} className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
            {busy ? "Saving…" : "Save links"}
          </button>
        </Form>

        <h2 className="mt-10 text-lg font-bold text-ink">How buyers see it</h2>
        <div className="mt-3 rounded-2xl bg-cream px-4 py-2">
          <SocialLinks links={links} storeName={store.name} storeSlug={store.slug} />
        </div>
        <p className="mt-3 text-sm text-slate-600">
          Your short Marzeneb link is <strong dir="ltr">/@{store.slug}</strong>. Click the gold Marzeneb icon above for <em>Copy</em>, <em>Share</em> and <em>QR code</em> to download a code you can print for your shop or packaging.
        </p>
      </main>
    </div>
  );
}
