import { useState } from "react";
import { Form } from "react-router";
import { LOCALES5, WATCH_PARTS, type WatchLayout, type WatchPart } from "../modules/design/design";
import type { VideoItem } from "../modules/videos/videos.server";
import { OVERLAY, VideoActions, VideoInfo } from "./Videos";

// Designer: order and look of the parts under each video on the Watch page,
// with a phone-shaped preview that updates as you change things (staff page, English).

const SAMPLE: VideoItem = {
  id: "00000000-0000-0000-0000-000000000000", platform: "tiktok", ref: "0", vertical: true, affiliate: null, streamHost: null,
  title: "Unboxing the new phone — is it worth it?", caption: "Free delivery in Addis Ababa this week 👇",
  thumbnail: null, views: 12400, likes: 830, createdAt: "2026-12-01T00:00:00Z", liked: false, comments: 46, shares: 12,
  store: {
    id: "00000000-0000-0000-0000-000000000001", followers: 1250, following: false,
    name: "Sample Store", slug: "sample-store", logoUrl: null, verified: true,
    social: [{ network: "tiktok", handle: "sample.store" }, { network: "instagram", handle: "sample.store" }, { network: "telegram", handle: "samplestore" }, { network: "whatsapp", handle: "251911223344" }],
  },
  items: [
    { id: "a", card: { kind: "product", product: { id: "a", slug: "a", title: "Smartphone 128 GB", department: "physical", category: "Phones", price: { amountMinor: 1500000, currency: "ETB" }, rating: 4.5, reviewCount: 10, store: { name: "Sample Store", verified: true }, deliveryNote: "" } } },
    { id: "b", card: { kind: "product", product: { id: "b", slug: "b", title: "Rugged phone case", department: "physical", category: "Phones", price: { amountMinor: 45000, currency: "ETB" }, rating: 4.8, reviewCount: 4, store: { name: "Sample Store", verified: true }, deliveryNote: "" } } },
  ],
};

const small = "rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-ink hover:bg-slate-50 disabled:opacity-40";
const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm";

function Choice<T extends string>({ legend, value, options, onChange }: { legend: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-ink">{legend}</legend>
      <div className="mt-1 flex flex-wrap gap-3 text-sm">
        {options.map(([v, l]) => (
          <label key={v} className="flex items-center gap-1.5">
            <input type="radio" checked={value === v} onChange={() => onChange(v)} className="accent-brand-700" /> {l}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function WatchLayoutEditor({ initial }: { initial: WatchLayout }) {
  const [w, setW] = useState<WatchLayout>(initial);
  const changed = JSON.stringify(w) !== JSON.stringify(initial);
  const set = <K extends keyof WatchLayout>(k: K, v: WatchLayout[K]) => setW((x) => ({ ...x, [k]: v }));
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= w.order.length) return;
    const o = [...w.order];
    [o[i], o[j]] = [o[j], o[i]];
    set("order", o);
  };
  const toggle = (p: WatchPart) => set("hidden", w.hidden.includes(p) ? w.hidden.filter((x) => x !== p) : [...w.hidden, p]);
  const label = (p: WatchPart) => WATCH_PARTS.find((x) => x.id === p)?.label ?? p;

  return (
    <section id="watch" className="mt-8 rounded-2xl bg-white p-5 ring-1 ring-brand-100">
      <h2 className="text-xl font-bold text-ink">▶ Watch page (videos)</h2>
      <p className="mt-1 text-sm text-slate-600">What buyers see under each store video, from top to bottom. The same layout is used on phones and computers.</p>

      <div className="mt-4 grid gap-8 lg:grid-cols-[1fr_auto]">
        <Form method="post" className="space-y-5">
          <input type="hidden" name="intent" value="save_watch" />
          <input type="hidden" name="watch" value={JSON.stringify(w)} />

          <ol className="space-y-2">
            {w.order.map((p, i) => {
              const hidden = w.hidden.includes(p);
              return (
                <li key={p} className={`flex flex-wrap items-center gap-2 rounded-xl p-2.5 ring-1 ${hidden ? "bg-slate-50 text-slate-400 ring-slate-200" : "bg-white ring-brand-200"}`}>
                  <span className="w-6 text-center text-sm font-bold">{i + 1}</span>
                  <span className={`flex-1 text-sm font-semibold ${hidden ? "line-through" : "text-ink"}`}>{label(p)}</span>
                  <button type="button" className={small} disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${label(p)} up`}>↑</button>
                  <button type="button" className={small} disabled={i === w.order.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${label(p)} down`}>↓</button>
                  <button type="button" className={small} onClick={() => toggle(p)} aria-pressed={!hidden}>{hidden ? "Show" : "Hide"}</button>
                </li>
              );
            })}
          </ol>

          <Choice legend="Like / Share / Views buttons" value={w.actions} onChange={(v) => set("actions", v)}
            options={[["side", "On the right side"], ["bottom", "In a row at the bottom"], ["hidden", "Hidden"]]} />
          <Choice legend="Buy items" value={w.itemSize} onChange={(v) => set("itemSize", v)}
            options={[["chips", "Small (picture, price, button in one line)"], ["cards", "Big cards"]]} />
          <Choice legend="Buy button colour" value={w.buyColor} onChange={(v) => set("buyColor", v)}
            options={[["gold", "Gold"], ["red", "Red"], ["green", "Green"], ["brand", "Main colour"], ["white", "White"]]} />
          <fieldset>
            <legend className="text-sm font-semibold text-ink">Buy button text <span className="font-normal text-slate-500">(leave empty for “Buy now” / “Order now”)</span></legend>
            <div className="mt-1 grid gap-2 sm:grid-cols-5">
              {LOCALES5.map((l) => (
                <label key={l} className="text-xs text-slate-500">{l.toUpperCase()}
                  <input lang={l} dir={l === "ar" ? "rtl" : "ltr"} maxLength={16} value={w.buyLabel[l] ?? ""}
                    onChange={(e) => set("buyLabel", { ...w.buyLabel, [l]: e.target.value })} className={`${input} mt-0.5`} />
                </label>
              ))}
            </div>
          </fieldset>
          <Choice legend="Shade over the video (behind the text)" value={w.overlay} onChange={(v) => set("overlay", v)}
            options={[["light", "Light"], ["medium", "Medium"], ["dark", "Dark"]]} />

          <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
            <input name="reason" required minLength={5} maxLength={300} placeholder="What did you change? (saved in the history)" className={`${input} max-w-sm flex-1`} />
            <button disabled={!changed} className="rounded-full bg-brand-700 px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50">Publish Watch layout</button>
            {changed && <button type="button" onClick={() => setW(initial)} className="text-sm font-semibold text-slate-600 hover:underline">Discard</button>}
          </div>
        </Form>

        {/* Phone-shaped live preview */}
        <div aria-label="Preview on a phone" className="mx-auto">
          <p className="mb-2 text-center text-xs font-semibold uppercase tracking-wide text-slate-500">Preview</p>
          <div className="pointer-events-none relative h-[560px] w-[290px] overflow-hidden rounded-[2.2rem] border-[10px] border-neutral-900 bg-gradient-to-b from-brand-700 via-brand-900 to-neutral-900 shadow-xl">
            <span className="absolute inset-0 flex items-center justify-center text-6xl text-white/30" aria-hidden="true">▶</span>
            {w.actions === "side" && <div className="absolute end-2 top-1/4 origin-top-right scale-90"><VideoActions video={SAMPLE} signedIn={false} /></div>}
            <div className={`absolute inset-x-0 bottom-0 bg-gradient-to-t ${OVERLAY[w.overlay]} to-transparent px-3 pb-3 pt-10 text-white`}>
              <VideoInfo video={SAMPLE} layout={w} compact preview />
              {w.actions === "bottom" && <div className="mt-2 origin-left scale-90"><VideoActions video={SAMPLE} signedIn={false} vertical={false} /></div>}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
