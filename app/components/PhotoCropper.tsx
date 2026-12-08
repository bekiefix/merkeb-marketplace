import { useEffect, useRef, useState } from "react";

// Pick a photo, then drag to move and use the slider to zoom. The frame shows
// exactly what will be saved. The picture is cut and shrunk in the browser,
// so only a small file is uploaded.

export type CropShape = "square" | "round" | "wide";
const OUTPUT: Record<CropShape, { w: number; h: number }> = {
  square: { w: 400, h: 400 }, // store logo
  round: { w: 400, h: 400 },  // profile photo (shown as a circle)
  wide: { w: 1500, h: 500 },  // cover (3 : 1)
};
const MAX_ORIGINAL = 25 * 1024 * 1024;

type Loaded = { img: HTMLImageElement; url: string };

/** Cuts the visible part of the image into a Blob (WebP, or JPEG where WebP isn't supported). */
async function exportCrop(img: HTMLImageElement, shape: CropShape, frameW: number, frameH: number, zoom: number, x: number, y: number) {
  const out = OUTPUT[shape];
  const canvas = document.createElement("canvas");
  canvas.width = out.w;
  canvas.height = out.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser can't edit pictures.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.w, out.h);
  // Same maths as the preview: base scale covers the frame, then zoom, then offset
  const base = Math.max(frameW / img.naturalWidth, frameH / img.naturalHeight);
  const s = base * zoom;
  const k = out.w / frameW; // frame → output pixels
  const drawW = img.naturalWidth * s * k;
  const drawH = img.naturalHeight * s * k;
  const left = (out.w - drawW) / 2 + x * k;
  const top = (out.h - drawH) / 2 + y * k;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, left, top, drawW, drawH);
  const toBlob = (type: string, q: number) => new Promise<Blob | null>((res) => canvas.toBlob(res, type, q));
  const blob = (await toBlob("image/webp", 0.85)) ?? (await toBlob("image/jpeg", 0.85));
  if (!blob) throw new Error("Couldn't prepare the picture.");
  return blob.type === "image/webp" || blob.type === "image/jpeg" ? blob : new Blob([blob], { type: "image/jpeg" });
}

export function PhotoCropper({ label, shape, currentUrl, onChange, removable, onRemove }: {
  label: string;
  shape: CropShape;
  currentUrl: string | null;
  onChange: (blob: Blob | null) => void;
  removable?: boolean;
  onRemove?: (remove: boolean) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const wide = shape === "wide";
  const [, rerender] = useState(0);
  useEffect(() => { if (loaded) rerender((n) => n + 1); }, [loaded]); // measure the frame once it is on screen

  useEffect(() => () => { if (loaded) URL.revokeObjectURL(loaded.url); }, [loaded]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function pick(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) { setError("Choose a JPG, PNG or WebP picture."); return; }
    if (file.size > MAX_ORIGINAL) { setError("That picture is larger than 25 MB."); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { setLoaded({ img, url }); setZoom(1); setPos({ x: 0, y: 0 }); };
    img.onerror = () => { URL.revokeObjectURL(url); setError("This picture can't be opened here. Try a JPG or PNG."); };
    img.src = url;
  }

  // Keep the picture covering the whole frame (no empty edges)
  function clamp(x: number, y: number, z = zoom) {
    const el = frame.current;
    if (!el || !loaded) return { x, y };
    const fw = el.clientWidth, fh = el.clientHeight;
    const base = Math.max(fw / loaded.img.naturalWidth, fh / loaded.img.naturalHeight);
    const w = loaded.img.naturalWidth * base * z, h = loaded.img.naturalHeight * base * z;
    const mx = Math.max(0, (w - fw) / 2), my = Math.max(0, (h - fh) / 2);
    return { x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  }

  async function confirm() {
    const el = frame.current;
    if (!el || !loaded) return;
    try {
      const blob = await exportCrop(loaded.img, shape, el.clientWidth, el.clientHeight, zoom, pos.x, pos.y);
      setPreview(URL.createObjectURL(blob));
      setRemoved(false);
      onRemove?.(false);
      onChange(blob);
      setLoaded(null);
      if (input.current) input.current.value = "";
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const shown = removed ? null : preview ?? currentUrl;
  const thumbClass = wide ? "h-24 w-full max-w-md rounded-xl" : `h-24 w-24 ${shape === "round" ? "rounded-full" : "rounded-2xl"}`;

  return (
    <div>
      <p className="text-sm font-semibold text-ink">{label}</p>
      {!loaded && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {shown ? <img src={shown} alt="" className={`${thumbClass} object-cover ring-1 ring-brand-100`} />
            : <span className={`${thumbClass} flex items-center justify-center bg-cream text-2xl ring-1 ring-brand-100`} aria-hidden="true">🖼️</span>}
          <div className="flex flex-wrap gap-2">
            <label className="cursor-pointer rounded-full border border-brand-200 bg-white px-4 py-2 text-sm font-semibold text-ink hover:bg-cream">
              {shown ? "Change" : "Choose picture"}
              <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
            </label>
            {removable && shown && (
              <button type="button" onClick={() => { setRemoved(true); setPreview(null); onChange(null); onRemove?.(true); }}
                className="rounded-full px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Remove</button>
            )}
            {preview && <span className="self-center text-xs text-brand-700">✓ Ready — press Save below</span>}
            {removed && <span className="self-center text-xs text-red-700">Will be removed when you save</span>}
          </div>
        </div>
      )}

      {loaded && (
        <div className="mt-2 space-y-3 rounded-2xl bg-cream p-3">
          <div
            ref={frame}
            className={`relative mx-auto touch-none select-none overflow-hidden bg-slate-200 ${wide ? "aspect-[3/1] w-full" : "aspect-square w-64"} ${shape === "round" ? "rounded-full" : "rounded-2xl"} cursor-grab active:cursor-grabbing`}
            onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); drag.current = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y }; }}
            onPointerMove={(e) => { if (drag.current) setPos(clamp(drag.current.x + e.clientX - drag.current.px, drag.current.y + e.clientY - drag.current.py)); }}
            onPointerUp={() => { drag.current = null; }}
            onPointerCancel={() => { drag.current = null; }}
            aria-label="Drag to move the picture"
          >
            <img
              src={loaded.url}
              alt=""
              draggable={false}
              className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
              style={(() => {
                const el = frame.current;
                const fw = el?.clientWidth ?? 256, fh = el?.clientHeight ?? 256;
                const base = Math.max(fw / loaded.img.naturalWidth, fh / loaded.img.naturalHeight);
                return {
                  width: loaded.img.naturalWidth * base * zoom,
                  height: loaded.img.naturalHeight * base * zoom,
                  transform: `translate(calc(-50% + ${pos.x}px), calc(-50% + ${pos.y}px))`,
                };
              })()}
            />
          </div>
          <label className="mx-auto flex max-w-sm items-center gap-3 text-sm text-ink">
            <span aria-hidden="true">➖</span>
            <span className="sr-only">Zoom</span>
            <input type="range" min={1} max={4} step={0.01} value={zoom} className="flex-1 accent-brand-700"
              onChange={(e) => { const z = Number(e.target.value); setZoom(z); setPos((p) => clamp(p.x, p.y, z)); }} />
            <span aria-hidden="true">➕</span>
          </label>
          <p className="text-center text-xs text-slate-600">Drag the picture to move it, use the slider to zoom.</p>
          <div className="flex justify-center gap-2">
            <button type="button" onClick={confirm} className="rounded-full bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-600">Use this</button>
            <button type="button" onClick={() => { setLoaded(null); if (input.current) input.current.value = ""; }} className="rounded-full px-5 py-2 text-sm font-semibold text-slate-600">Cancel</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}
