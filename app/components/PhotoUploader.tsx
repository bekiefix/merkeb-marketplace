import { useRef, useState } from "react";
import { useNavigation, useSubmit } from "react-router";
import { MAX_ORIGINAL_BYTES, resizeImage } from "../lib/image-resize";

// Picks photos, shrinks them in the browser, then uploads them.
export function PhotoUploader({ remaining }: { remaining: number }) {
  const submit = useSubmit();
  const navigation = useNavigation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const uploading = navigation.state === "submitting" && navigation.formData?.get("intent") === "upload";

  async function handleFiles(list: FileList | null) {
    setError(null);
    if (!list || list.length === 0) return;
    let files = Array.from(list);
    if (files.length > remaining) {
      setError(`You can add ${remaining} more photo${remaining === 1 ? "" : "s"}. Only the first ${remaining} will be used.`);
      files = files.slice(0, remaining);
    }

    const form = new FormData();
    form.set("intent", "upload");
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (file.size > MAX_ORIGINAL_BYTES) throw new Error(`“${file.name}” is larger than 25 MB.`);
        setProgress(`Preparing photo ${i + 1} of ${files.length}…`);
        const large = await resizeImage(file, 1600, 0.82);
        const thumb = await resizeImage(file, 480, 0.78);
        const ext = large.blob.type === "image/webp" ? "webp" : "jpg";
        form.append("large", new File([large.blob], `photo-${i}.${ext}`, { type: large.blob.type }));
        form.append("thumb", new File([thumb.blob], `photo-${i}-thumb.${ext}`, { type: thumb.blob.type }));
        form.append("width", String(large.width));
        form.append("height", String(large.height));
      }
    } catch (e) {
      setProgress(null);
      setError((e as Error).message);
      return;
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }

    setProgress("Uploading…");
    submit(form, { method: "post", encType: "multipart/form-data" });
  }

  const busy = uploading || (progress !== null && progress !== "Uploading…");
  if (remaining <= 0) {
    return <p className="rounded-xl bg-cream p-4 text-sm text-slate-600">You've added the maximum of 6 photos.</p>;
  }

  return (
    <div>
      <label
        className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition ${
          busy ? "border-brand-200 bg-brand-50" : "border-brand-200 bg-white hover:border-gold-400 hover:bg-gold-50"
        }`}
      >
        <span className="text-4xl" aria-hidden="true">📷</span>
        <span className="mt-2 font-semibold text-ink">
          {busy || uploading ? (uploading ? "Uploading…" : progress) : "Add photos"}
        </span>
        <span className="mt-1 text-sm text-slate-600">
          JPG, PNG or WebP · up to {remaining} more · we shrink them automatically to save data
        </span>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled={busy || uploading}
          className="sr-only"
          onChange={(e) => handleFiles(e.currentTarget.files)}
        />
      </label>
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      )}
    </div>
  );
}
