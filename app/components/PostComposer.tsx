// "What's new?" box at the top of the feed: text, up to 4 photos, and a shared product.
import { useEffect, useState } from "react";
import { Form, useFetcher } from "react-router";
import { Avatar } from "./Avatar";
import { resizeImage, MAX_ORIGINAL_BYTES } from "../lib/image-resize";
import { useT, useTx } from "../i18n/useT";
import { POST_MAX_CHARS, POST_MAX_PHOTOS, POST_PHOTO_MAX_SIDE } from "../modules/social/posts";

type Shared = { id: string; title: string } | null;
type Picked = { file: File; url: string };

export function PostComposer({ name, avatarUrl, shared }: { name: string; avatarUrl: string | null; shared: Shared }) {
  const t = useT();
  const tx = useTx();
  const f = useFetcher<{ ok: boolean; key?: string }>();
  const [body, setBody] = useState("");
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [listing, setListing] = useState<Shared>(shared);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = f.state !== "idle";

  // Clear the box after a successful post
  useEffect(() => {
    if (f.state === "idle" && f.data?.ok) {
      setBody("");
      setPhotos((old) => { old.forEach((p) => URL.revokeObjectURL(p.url)); return []; });
      setListing(null);
    }
  }, [f.state, f.data]);

  async function pick(list: FileList | null) {
    if (!list?.length) return;
    setError(null);
    const room = POST_MAX_PHOTOS - photos.length;
    if (list.length > room) setError(t("feed.err_photos"));
    setBusy(true);
    const next: Picked[] = [];
    for (const file of Array.from(list).slice(0, room)) {
      if (file.size > MAX_ORIGINAL_BYTES) { setError(t("feed.err_photo_type")); continue; }
      try {
        const { blob } = await resizeImage(file, POST_PHOTO_MAX_SIDE);
        const small = new File([blob], blob.type === "image/webp" ? "photo.webp" : "photo.jpg", { type: blob.type });
        next.push({ file: small, url: URL.createObjectURL(small) });
      } catch {
        setError(t("feed.err_photo_type"));
      }
    }
    setPhotos((old) => [...old, ...next]);
    setBusy(false);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData();
    fd.set("intent", "post");
    fd.set("body", body);
    if (listing) fd.set("listing", listing.id);
    photos.forEach((p) => fd.append("photos", p.file));
    f.submit(fd, { method: "post", action: "/feed", encType: "multipart/form-data" });
  }

  const empty = !body.trim() && photos.length === 0 && !listing;
  return (
    <Form method="post" action="/feed" encType="multipart/form-data" onSubmit={submit} className="rounded-2xl bg-white p-4 ring-1 ring-brand-100">
      <input type="hidden" name="intent" value="post" />
      <div className="flex gap-3">
        <Avatar name={name} url={avatarUrl} size={44} />
        <div className="min-w-0 flex-1">
          <label htmlFor="post-body" className="sr-only">{t("feed.compose_label")}</label>
          <textarea id="post-body" name="body" value={body} onChange={(e) => setBody(e.target.value)} maxLength={POST_MAX_CHARS} rows={3}
            placeholder={t("feed.compose_placeholder")} className="w-full resize-y rounded-xl border border-brand-200 px-3 py-2 text-ink" />
          {body.length > POST_MAX_CHARS - 200 && <p className="text-end text-xs text-slate-500">{body.length}/{POST_MAX_CHARS}</p>}
        </div>
      </div>

      {photos.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {photos.map((p, i) => (
            <li key={p.url} className="relative">
              <img src={p.url} alt={t("feed.photo_n", { n: i + 1 })} className="h-20 w-20 rounded-lg object-cover" />
              <button type="button" aria-label={t("feed.remove_photo", { n: i + 1 })}
                onClick={() => { URL.revokeObjectURL(p.url); setPhotos(photos.filter((x) => x !== p)); }}
                className="absolute -end-2 -top-2 h-6 w-6 rounded-full bg-ink text-xs font-bold text-white">✕</button>
            </li>
          ))}
        </ul>
      )}

      {listing && (
        <p className="mt-3 flex items-center gap-2 rounded-xl bg-cream px-3 py-2 text-sm">
          <span aria-hidden="true">🛍️</span>
          <span className="min-w-0 flex-1 truncate">{t("feed.sharing_product", { title: listing.title })}</span>
          <input type="hidden" name="listing" value={listing.id} />
          <button type="button" onClick={() => setListing(null)} className="font-semibold text-slate-600 hover:underline">{t("feed.remove")}</button>
        </p>
      )}

      {(error || (f.data && !f.data.ok && f.data.key)) && <p role="alert" className="mt-2 text-sm text-red-700">{error ?? tx(f.data?.key)}</p>}
      {f.data?.ok && f.state === "idle" && <p role="status" className="mt-2 text-sm text-brand-800">{t("feed.posted")}</p>}

      <div className="mt-3 flex items-center justify-between gap-2">
        <label className={`cursor-pointer rounded-full px-3 py-1.5 text-sm font-semibold text-brand-800 hover:bg-brand-50 ${photos.length >= POST_MAX_PHOTOS ? "pointer-events-none opacity-40" : ""}`}>
          📷 {t("feed.add_photos")}
          <input type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple className="sr-only"
            disabled={photos.length >= POST_MAX_PHOTOS} onChange={(e) => { void pick(e.target.files); e.target.value = ""; }} />
        </label>
        <button disabled={empty || busy || sending} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-bold text-white disabled:opacity-50">
          {sending ? t("feed.posting") : t("feed.post")}
        </button>
      </div>
    </Form>
  );
}
