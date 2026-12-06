import { data, Form, redirect, useNavigation, useSearchParams } from "react-router";
import type { Route } from "./+types/seller.listings.files";
import { SiteHeader } from "../components/SiteHeader";
import { requireUser } from "../modules/auth/session.server";
import { requireMyStore } from "../modules/catalog/seller-listings.server";
import { formatBytes } from "../lib/format";
import {
  ACCEPT,
  deleteDigitalFile,
  getListingFiles,
  MAX_FILES,
  uploadDigitalFile,
} from "../modules/catalog/files.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Download files — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

async function loadOwnDigitalListing(request: Request, id: string) {
  const session = await requireUser(request);
  const store = await requireMyStore(session.supabase, session.user.id, session.headers);
  if (!UUID.test(id)) throw new Response("Not found", { status: 404, headers: session.headers });
  const { data: listing } = await session.supabase
    .from("listings")
    .select("id, title, department, status")
    .eq("id", id)
    .eq("store_id", store.id)
    .maybeSingle();
  if (!listing || listing.status === "removed") throw new Response("Not found", { status: 404, headers: session.headers });
  if (listing.department !== "digital") throw redirect(`/seller/listings/${id}`, { headers: session.headers });
  return { ...session, store, listing };
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const { user, supabase, headers, listing } = await loadOwnDigitalListing(request, params.id);
  const [{ data: profile }, files, { count: downloads }] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
    getListingFiles(supabase, [listing.id as string]),
    supabase.from("download_events").select("id, listing_files!inner(listing_id)", { count: "exact", head: true }).eq("listing_files.listing_id", listing.id),
  ]);
  return data(
    {
      displayName: profile?.display_name ?? user.email ?? "Seller",
      listing: { id: listing.id as string, title: listing.title as string, status: listing.status as string },
      files,
      downloads: downloads ?? 0,
      maxFiles: MAX_FILES,
      accept: ACCEPT,
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers, store, listing } = await loadOwnDigitalListing(request, params.id);
  const form = await request.formData();
  if (form.get("intent") === "delete") {
    const fileId = String(form.get("fileId") ?? "");
    const ok = UUID.test(fileId) && (await deleteDigitalFile(supabase, listing.id as string, fileId));
    return data({ ok, message: ok ? "File deleted." : "Couldn't delete that file." }, { headers });
  }
  const result = await uploadDigitalFile(supabase, {
    storeId: store.id,
    listingId: listing.id as string,
    file: form.get("file") as File | null,
  });
  return data(result, { status: result.ok ? 200 : 400, headers });
}

export default function ListingFiles({ loaderData, actionData }: Route.ComponentProps) {
  const { displayName, listing, files, downloads, maxFiles, accept } = loaderData;
  const navigation = useNavigation();
  const uploading = navigation.state === "submitting" && navigation.formData?.get("intent") === "upload";
  const [params] = useSearchParams();

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName }} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12">
        <a href="/seller/listings" className="text-sm font-semibold text-brand-700">← Your listings</a>
        <h1 className="mt-4 text-3xl font-bold text-ink">Download files</h1>
        <p className="mt-2 rounded-xl bg-gold-50 p-3 text-sm text-gold-900">🔎 Marzeneb checks every new file of a digital product before buyers can see it. Your approved version stays on sale meanwhile.</p>
        <p className="mt-1 text-slate-600">{listing.title}</p>

        {params.get("new") === "1" && !actionData && (
          <p className="mt-6 rounded-xl bg-brand-50 p-4 text-sm text-brand-800">
            ✅ Listing saved. Now upload the file buyers will receive.
          </p>
        )}
        {actionData?.message && (
          <p role="status" className={`mt-6 rounded-xl p-4 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>
            {actionData.message}
          </p>
        )}
        {files.length === 0 && (
          <p className="mt-6 rounded-xl bg-gold-100 p-4 text-sm text-gold-900">
            ⚠️ This listing has no file yet. Buyers would have nothing to download.
          </p>
        )}

        {files.length < maxFiles && (
          <Form method="post" encType="multipart/form-data" className="mt-8 rounded-2xl border-2 border-dashed border-brand-200 bg-white p-6">
            <input type="hidden" name="intent" value="upload" />
            <label htmlFor="file" className="block font-semibold text-ink">
              📁 Choose a file
            </label>
            <p className="mt-1 text-sm text-slate-600">PDF, ZIP, EPUB, MP3, MP4, images or Office files · max 25 MB · stored privately</p>
            <input id="file" name="file" type="file" accept={accept} required className="mt-4 block w-full text-sm" />
            <button
              type="submit"
              disabled={uploading}
              className="mt-4 rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
            >
              {uploading ? "Uploading… (large files take a while)" : "Upload file"}
            </button>
          </Form>
        )}

        {files.length > 0 && (
          <section className="mt-8">
            <h2 className="font-semibold text-ink">
              Files ({files.length}/{maxFiles}) · {downloads} buyer download{downloads === 1 ? "" : "s"}
            </h2>
            <ul className="mt-3 divide-y divide-brand-50 overflow-hidden rounded-2xl border border-brand-100 bg-white">
              {files.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center gap-3 p-4">
                  <span aria-hidden="true" className="text-2xl">📄</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-ink">{f.file_name}</p>
                    <p className="text-xs text-slate-500">{formatBytes(f.size_bytes)}</p>
                  </div>
                  <Form method="post" action={`/download/${f.id}`} reloadDocument>
                    <button className="rounded-full px-3 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">Test download</button>
                  </Form>
                  <Form method="post" onSubmit={(e) => { if (!confirm("Delete this file? Buyers will no longer be able to download it.")) e.preventDefault(); }}>
                    <input type="hidden" name="fileId" value={f.id} />
                    <button name="intent" value="delete" className="rounded-full px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50">Delete</button>
                  </Form>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="mt-8 flex flex-wrap gap-3">
          <a href={`/seller/listings/${listing.id}/photos`} className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600">
            Next: cover photos
          </a>
          <a href="/seller/listings" className="rounded-full border border-brand-700 px-6 py-2.5 font-semibold text-brand-700 hover:bg-brand-50">
            Done
          </a>
        </div>
      </main>
    </div>
  );
}
