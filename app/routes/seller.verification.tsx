import { useState } from "react";
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/seller.verification";
import { SiteHeader } from "../components/SiteHeader";
import { VerifiedBadge } from "../components/VerifiedBadge";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import {
  REQUEST_COLUMNS,
  removeDocuments,
  uploadDocuments,
  verificationErrorText,
  type VerificationRequest,
} from "../modules/verification/verification.server";
import { formatDateTime } from "../lib/format";

const MAX_DOCS = 3; // same limit as the server and database

export function meta({}: Route.MetaArgs) {
  return [{ title: "Get verified — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect("/login?redirectTo=/seller/verification", { headers });
  const store = await requireMyStore(supabase, user.id, headers);
  const { data: rows } = await supabase
    .from("verification_requests")
    .select(REQUEST_COLUMNS)
    .eq("store_id", store.id)
    .order("created_at", { ascending: false })
    .limit(10);
  const { data: st } = await supabase.from("stores").select("verification_status, status").eq("id", store.id).single();
  return data(
    {
      headerUser,
      store: { name: store.name, status: st?.status ?? "active", verification: (st?.verification_status ?? "unverified") as string },
      requests: (rows as VerificationRequest[] | null) ?? [],
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

type Errors = Partial<Record<"businessName" | "tin" | "documents" | "form", string>>;

export async function action({ request }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const store = await requireMyStore(supabase, user.id, headers);
  const form = await request.formData();

  const businessName = String(form.get("businessName") ?? "").trim();
  const businessType = form.get("businessType") === "registered_business" ? "registered_business" : "individual";
  const tin = String(form.get("tin") ?? "").replace(/\s/g, "");
  const note = String(form.get("note") ?? "").trim().slice(0, 1000);
  const files = form.getAll("documents").filter((f): f is File => typeof f === "object" && f !== null && "size" in f && (f as File).size > 0);

  const errors: Errors = {};
  if (businessName.length < 2 || businessName.length > 120) errors.businessName = "Write the business or seller name.";
  if (tin && !/^\d{10}$/.test(tin)) errors.tin = "A TIN has exactly 10 digits (or leave it empty).";
  if (files.length < 1 || files.length > MAX_DOCS) errors.documents = `Add 1 to ${MAX_DOCS} documents.`;
  if (form.get("confirm") !== "yes") errors.form = "Please confirm that the documents belong to you or your business.";
  if (Object.keys(errors).length) return data({ errors }, { status: 400, headers });

  const uploaded = await uploadDocuments(supabase, store.id, files);
  if (uploaded.error || !uploaded.paths) return data({ errors: { documents: uploaded.error } as Errors }, { status: 400, headers });

  const { error } = await supabase.rpc("submit_verification", {
    business_name: businessName,
    business_type: businessType,
    tin_number: tin || null,
    note: note || null,
    documents: uploaded.paths,
  });
  if (error) {
    await removeDocuments(supabase, uploaded.paths); // don't leave files behind
    return data({ errors: { form: verificationErrorText(error.message) ?? "Something went wrong. Please try again." } as Errors }, { status: 400, headers });
  }
  throw redirect("/seller/verification", { headers });
}

const STATUS = {
  pending: { label: "Waiting for review", className: "bg-gold-100 text-gold-900" },
  approved: { label: "Approved", className: "bg-brand-100 text-brand-800" },
  rejected: { label: "Not approved", className: "bg-red-100 text-red-800" },
} as const;

const inputClass = "mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-100";

export default function SellerVerification({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, store, requests } = loaderData;
  const errors: Errors = actionData?.errors ?? {};
  const busy = useNavigation().state === "submitting";
  const [count, setCount] = useState(0);
  const canApply = store.status === "active" && (store.verification === "unverified" || store.verification === "rejected");

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <a href="/seller" className="text-sm font-semibold text-brand-700">← Seller dashboard</a>
        <h1 className="mt-3 flex items-center gap-3 text-3xl font-bold text-ink">Get verified <VerifiedBadge /></h1>
        <p className="mt-2 text-slate-600">
          The ✓ Verified badge shows buyers that Marzeneb checked who runs <strong>{store.name}</strong>. Verified stores earn more trust.
        </p>

        {store.verification === "verified" && (
          <p className="mt-6 rounded-2xl bg-brand-50 p-5 text-brand-800 ring-1 ring-brand-100">✅ <strong>Your store is verified.</strong> The ✓ badge appears on your store and listings.</p>
        )}
        {store.verification === "pending" && (
          <p className="mt-6 rounded-2xl bg-gold-50 p-5 text-gold-900 ring-1 ring-gold-200">⏳ <strong>Your request is being reviewed.</strong> You'll get a 🔔 notification with the decision.</p>
        )}

        {canApply && (
          <Form method="post" encType="multipart/form-data" className="mt-6 space-y-5 rounded-2xl bg-white p-6 ring-1 ring-brand-100" noValidate>
            <h2 className="text-lg font-bold text-ink">{store.verification === "rejected" ? "Send a new request" : "Send a request"}</h2>
            <p className="rounded-xl bg-red-50 p-3 text-xs text-red-800">
              🧪 <strong>Test version:</strong> upload a <em>sample</em> document only (for example a page with the words "TEST LICENCE"). Never upload a real ID card or licence while Marzeneb is a prototype.
            </p>
            {errors.form && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{errors.form}</p>}

            <div>
              <label htmlFor="businessName" className="text-sm font-semibold text-ink">Business or seller name</label>
              <input id="businessName" name="businessName" required maxLength={120} defaultValue={store.name} className={inputClass} aria-invalid={Boolean(errors.businessName)} />
              {errors.businessName && <p className="mt-1 text-xs text-red-700">{errors.businessName}</p>}
            </div>

            <fieldset>
              <legend className="text-sm font-semibold text-ink">I am…</legend>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                <label className="flex items-center gap-2 rounded-xl border border-brand-200 px-3 py-2.5 text-sm"><input type="radio" name="businessType" value="individual" defaultChecked /> An individual seller</label>
                <label className="flex items-center gap-2 rounded-xl border border-brand-200 px-3 py-2.5 text-sm"><input type="radio" name="businessType" value="registered_business" /> A registered business</label>
              </div>
            </fieldset>

            <div>
              <label htmlFor="tin" className="text-sm font-semibold text-ink">TIN <span className="font-normal text-slate-500">(optional, 10 digits)</span></label>
              <input id="tin" name="tin" inputMode="numeric" maxLength={12} placeholder="0012345678" className={inputClass} aria-invalid={Boolean(errors.tin)} />
              {errors.tin && <p className="mt-1 text-xs text-red-700">{errors.tin}</p>}
            </div>

            <div>
              <label htmlFor="documents" className="text-sm font-semibold text-ink">Documents (1–3)</label>
              <p className="text-xs text-slate-500">Trade licence or ID · PDF, JPG, PNG or WebP · max 5 MB each. Only you and Marzeneb staff can open them, and they are deleted after the decision.</p>
              <input id="documents" name="documents" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => setCount(e.currentTarget.files?.length ?? 0)}
                className="mt-2 block w-full text-sm file:mr-3 file:rounded-full file:border-0 file:bg-brand-50 file:px-4 file:py-2 file:font-semibold file:text-brand-800" />
              {count > MAX_DOCS && <p className="mt-1 text-xs text-red-700">Choose at most {MAX_DOCS} files.</p>}
              {errors.documents && <p className="mt-1 text-xs text-red-700">{errors.documents}</p>}
            </div>

            <div>
              <label htmlFor="note" className="text-sm font-semibold text-ink">Note for the reviewer <span className="font-normal text-slate-500">(optional)</span></label>
              <textarea id="note" name="note" rows={3} maxLength={1000} className={inputClass} />
            </div>

            <label className="flex items-start gap-2 text-sm text-slate-700">
              <input type="checkbox" name="confirm" value="yes" className="mt-1" />
              I confirm these documents belong to me or my business.
            </label>

            <button disabled={busy || count > MAX_DOCS} className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
              {busy ? "Uploading…" : "Send for review"}
            </button>
          </Form>
        )}

        {requests.length > 0 && (
          <>
            <h2 className="mt-10 text-xl font-bold text-ink">My requests</h2>
            <ul className="mt-3 space-y-3">
              {requests.map((r) => (
                <li key={r.id} className="rounded-2xl bg-white p-4 text-sm ring-1 ring-brand-100">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-ink">{r.business_name}</span>
                    <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS[r.status].className}`}>{STATUS[r.status].label}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Sent {formatDateTime(r.created_at)} · {r.document_count} document{r.document_count === 1 ? "" : "s"}
                    {r.documents_deleted_at ? " · documents deleted" : ""}
                  </p>
                  {r.decision_reason && <p className="mt-2 text-slate-700">Marzeneb: “{r.decision_reason}”</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </div>
  );
}
