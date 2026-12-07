import { useEffect, useMemo, useState } from "react";
import { useFetcher } from "react-router";
import { cleanText, keywordsFromText, listingSeoScore } from "../modules/seo/seo";

type Idea = { keyword: string; source: "search" | "category"; count: number };

/** Live SEO score, Google preview and keyword ideas while writing a listing. */
export function SeoHelper({ title, description, categoryId, photos, storeSlug, listingSlug, priceText }: {
  title: string; description: string; categoryId: string; photos?: number; storeSlug?: string; listingSlug?: string; priceText?: string;
}) {
  const [keyword, setKeyword] = useState("");
  const [host, setHost] = useState("marzeneb.com");
  const ideas = useFetcher<{ ideas: Idea[] }>();

  useEffect(() => setHost(window.location.host), []);

  // Ask for ideas when the category or title settles (not on every key press)
  useEffect(() => {
    if (!categoryId) return;
    const id = setTimeout(() => {
      ideas.load(`/seller/seo-ideas?category=${encodeURIComponent(categoryId)}&title=${encodeURIComponent(title.slice(0, 140))}`);
    }, 700);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryId, title]);

  const { score, checks } = useMemo(
    () => listingSeoScore({ title, description, keyword, photos, category: categoryId !== "" }),
    [title, description, keyword, photos, categoryId],
  );
  const ownWords = useMemo(() => keywordsFromText(`${title} ${description}`, 6), [title, description]);
  const color = score >= 80 ? "bg-brand-600" : score >= 50 ? "bg-gold-500" : "bg-red-500";
  const label = score >= 80 ? "Great" : score >= 50 ? "Good start" : "Needs work";
  const shownTitle = `${title || "Your listing title"}${priceText ? ` – ${priceText}` : ""} | Marzeneb`;
  const shownDesc = cleanText(description) || "Write a description: Google shows the first sentences here.";
  const list = ideas.data?.ideas ?? [];

  return (
    <section aria-labelledby="seo-help" className="rounded-2xl border border-brand-100 bg-cream/60 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="seo-help" className="font-bold text-ink">🔎 Get found on Google</h2>
        <span className="font-semibold text-ink">SEO score: {score}/100 · {label}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-white" role="progressbar" aria-valuenow={score} aria-valuemin={0} aria-valuemax={100} aria-label="SEO score">
        <div className={`h-full ${color} transition-all`} style={{ width: `${score}%` }} />
      </div>

      {/* How it looks in Google */}
      <div className="mt-4 rounded-xl bg-white p-3 shadow-sm" aria-label="Google preview">
        <p className="truncate text-xs text-slate-600">{host} › store › {storeSlug ?? "your-store"}{listingSlug ? ` › ${listingSlug}` : ""}</p>
        <p className="truncate text-lg leading-snug text-[#1a0dab]">{shownTitle.length > 65 ? `${shownTitle.slice(0, 64)}…` : shownTitle}</p>
        <p className="line-clamp-2 text-[13px] text-slate-700">{shownDesc}</p>
      </div>

      <div className="mt-4">
        <label htmlFor="seo-keyword" className="font-semibold text-ink">Main keyword <span className="font-normal text-slate-500">(what a buyer would type — not saved)</span></label>
        <input id="seo-keyword" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="e.g. samsung a15"
          className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2" />
        {(list.length > 0 || ownWords.length > 0) && (
          <div className="mt-2">
            <p className="text-xs text-slate-600">Ideas — tap one to use it:</p>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {list.map((i) => (
                <li key={`${i.source}-${i.keyword}`}>
                  <button type="button" onClick={() => setKeyword(i.keyword)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${keyword === i.keyword ? "bg-brand-700 text-white ring-brand-700" : "bg-white text-ink ring-brand-200 hover:bg-brand-50"}`}
                    title={i.source === "search" ? `Searched ${i.count} times on Marzeneb` : `Used by ${i.count} sellers in this category`}>
                    {i.source === "search" ? "🔥" : "🏷️"} {i.keyword} <span className="font-normal opacity-70">{i.count}</span>
                  </button>
                </li>
              ))}
              {ownWords.filter((w) => !list.some((i) => i.keyword === w)).map((w) => (
                <li key={`own-${w}`}>
                  <button type="button" onClick={() => setKeyword(w)} className={`rounded-full px-3 py-1 text-xs ring-1 ${keyword === w ? "bg-brand-700 text-white ring-brand-700" : "bg-white text-slate-700 ring-brand-100"}`}>{w}</button>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-slate-500">🔥 = searched on Marzeneb · 🏷️ = common in this category</p>
          </div>
        )}
      </div>

      <ul className="mt-4 space-y-1">
        {checks.map((c) => (
          <li key={c.id} className={`flex gap-2 ${c.ok ? "text-brand-800" : "text-slate-700"}`}>
            <span aria-hidden="true">{c.ok ? "✅" : "⬜"}</span>
            <span>{c.tip}</span>
            <span className="sr-only">{c.ok ? "done" : "to do"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
