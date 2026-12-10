import { useState } from "react";
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/affiliate.profile";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { getMyAffiliate, getProgram } from "../modules/affiliates/affiliates.server";
import { affiliateErrorText, HANDLE, PAYOUT_METHODS } from "../modules/affiliates/affiliates";
import { DashHeader } from "../components/DashboardWidgets";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Affiliate profile — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/affiliate/profile", { headers });
  const [program, me] = await Promise.all([getProgram(supabase), getMyAffiliate(supabase, user.id)]);
  return data({ program, me }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const get = (k: string) => String(form.get(k) ?? "").trim();
  const handle = get("handle").toLowerCase().replace(/^@/, "");
  if (!HANDLE.test(handle)) return data({ error: affiliateErrorText("BAD_HANDLE") }, { status: 400, headers });
  const method = get("method");
  if (!PAYOUT_METHODS.some((m) => m.id === method)) return data({ error: "Choose how you want to be paid." }, { status: 400, headers });
  const { data: status, error } = await supabase.rpc("affiliate_save_profile", {
    new_handle: handle, new_name: get("name"), new_bio: get("bio") || null, new_socials: get("socials"),
    new_method: method, new_provider: method === "bank" ? get("provider") || null : null,
    new_account_name: get("accountName"), new_account_number: get("accountNumber"),
  });
  if (error) return data({ error: affiliateErrorText(error.message) }, { status: 400, headers });
  throw redirect(`/affiliate?saved=${status === "pending" ? "applied" : "1"}`, { headers });
}

const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

export default function AffiliateProfile({ loaderData, actionData }: Route.ComponentProps) {
  const { program, me } = loaderData;
  const busy = useNavigation().state === "submitting";
  const [method, setMethod] = useState(me?.payout_method ?? "telebirr");
  const isNew = !me;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <DashHeader title={isNew ? "Become an affiliate marketer" : "Affiliate profile & payout"}
        subtitle={isNew ? "Make videos about products on Marzeneb, post them on your social media, and earn a commission from each sale." : "Your public name, where you post, and where Marzeneb sends your commission."} />

      {!program.ready && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">Run migration 0045 first (Supabase → SQL Editor).</p>}
      {program.ready && isNew && !program.live && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">The affiliate program is not open right now. Please come back later.</p>
      )}
      {me?.status === "rejected" && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          Your last application was not approved{me.status_reason ? `: ${me.status_reason}` : "."} Update your details and save to apply again.
        </p>
      )}
      {actionData?.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{actionData.error}</p>}

      <Form method="post" className="space-y-4 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <label className="block text-sm font-semibold text-ink">Username (your page: marzeneb…/a/<b>username</b>)
          <input name="handle" required defaultValue={me?.handle ?? ""} readOnly={me?.status === "approved"} pattern="@?[a-zA-Z0-9_]{3,30}"
            placeholder="hana_reviews" className={`${field} ${me?.status === "approved" ? "bg-slate-100" : ""}`} />
          {me?.status === "approved" && <span className="mt-1 block text-xs font-normal text-slate-500">Can't change after approval — your shared links use it.</span>}
        </label>
        <label className="block text-sm font-semibold text-ink">Name shown on your videos
          <input name="name" required minLength={2} maxLength={80} defaultValue={me?.display_name ?? ""} className={field} />
        </label>
        <label className="block text-sm font-semibold text-ink">About you (optional)
          <textarea name="bio" maxLength={300} rows={2} defaultValue={me?.bio ?? ""} placeholder="I review phones and electronics in Amharic." className={field} />
        </label>
        <label className="block text-sm font-semibold text-ink">Your social media accounts (links, one per line)
          <textarea name="socials" required minLength={5} maxLength={1000} rows={3} defaultValue={me?.socials ?? ""}
            placeholder={"https://www.tiktok.com/@hana_reviews\nhttps://youtube.com/@hanareviews"} className={field} />
          <span className="mt-1 block text-xs font-normal text-slate-500">The admin checks these before approving you.</span>
        </label>

        <fieldset className="space-y-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
          <legend className="px-1 text-sm font-bold text-ink">💸 Where we send your commission</legend>
          <label className="block text-sm font-semibold text-ink">Method
            <select name="method" value={method} onChange={(e) => setMethod(e.target.value)} className={field}>
              {PAYOUT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </label>
          {method === "bank" && (
            <label className="block text-sm font-semibold text-ink">Bank name
              <input name="provider" required maxLength={80} defaultValue={me?.payout_provider_name ?? ""} placeholder="Commercial Bank of Ethiopia" className={field} />
            </label>
          )}
          <label className="block text-sm font-semibold text-ink">Account holder name
            <input name="accountName" required minLength={2} maxLength={80} defaultValue={me?.payout_account_name ?? ""} className={field} />
          </label>
          <label className="block text-sm font-semibold text-ink">{method === "bank" ? "Account number" : "Phone number"}
            <input name="accountNumber" required inputMode="numeric" pattern="[0-9+ \-]{6,30}" defaultValue={me?.payout_account_number ?? ""} className={field} />
          </label>
          <p className="text-xs text-slate-500">Only you and Marzeneb admins can see this.</p>
        </fieldset>

        <button disabled={busy || (isNew && !program.live)} className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white disabled:opacity-50">
          {busy ? "Saving…" : isNew || me?.status === "rejected" ? "Send application" : "Save"}
        </button>
      </Form>
    </div>
  );
}
