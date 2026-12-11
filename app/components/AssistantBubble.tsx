import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useRouteLoaderData } from "react-router";
import { useT, useTx } from "../i18n/useT";

type Link = { title: string; url: string; subtitle?: string; image?: string | null };
type Msg = { role: "user" | "assistant"; content: string; links?: Link[]; error?: boolean };
type Reply = { ok: true; text: string; links: Link[]; remaining: number } | { ok: false; reason: string; signedIn?: boolean };

const STORE_KEY = "marzeneb-assistant";
const SUGGESTIONS = ["assistant.q_order", "assistant.q_seller", "assistant.q_courier", "assistant.q_delivery", "assistant.q_pay"] as const;

function load(): Msg[] {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    const v = raw ? (JSON.parse(raw) as Msg[]) : [];
    return Array.isArray(v) ? v.slice(-30) : [];
  } catch {
    return [];
  }
}
function save(msgs: Msg[]) {
  try { sessionStorage.setItem(STORE_KEY, JSON.stringify(msgs.slice(-30))); } catch { /* private mode: keep in memory only */ }
}

/** Safe tiny formatter: **bold**, numbered/bullet lines, and links to Marzeneb pages only. */
function Rich({ text }: { text: string }) {
  const inline = (s: string, key: string): ReactNode[] => {
    const out: ReactNode[] = [];
    const re = /\*\*([^*]+)\*\*|\[([^\]]{1,80})\]\((\/[^\s)]{0,200})\)|(?<![\w/])(\/(?:[a-z0-9-]+)(?:\/[a-z0-9-]+)*(?:\?[^\s)]*)?)/gi;
    let last = 0, m: RegExpExecArray | null, i = 0;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index));
      if (m[1]) out.push(<strong key={`${key}b${i++}`}>{m[1]}</strong>);
      else {
        const href = m[3] ?? m[4];
        out.push(<a key={`${key}a${i++}`} href={href} className="font-semibold text-brand-700 underline">{m[2] ?? href}</a>);
      }
      last = m.index + m[0].length;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  };
  return (
    <>
      {text.split(/\n+/).map((line, i) => {
        const l = line.trim();
        if (!l) return null;
        const bullet = /^([-*•]|\d+[.)])\s+/.exec(l);
        return (
          <p key={i} className={bullet ? "ms-1 flex gap-1.5" : "mt-1 first:mt-0"}>
            {bullet && <span className="shrink-0 font-semibold">{/\d/.test(bullet[1]) ? bullet[1] : "•"}</span>}
            <span>{inline(bullet ? l.slice(bullet[0].length) : l, `l${i}`)}</span>
          </p>
        );
      })}
    </>
  );
}

export function AssistantBubble() {
  const root = useRouteLoaderData("root") as { assistant?: boolean } | undefined;
  const { pathname } = useLocation();
  const t = useT();
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { setMsgs(load()); }, []);
  useEffect(() => { save(msgs); list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" }); }, [msgs]);
  useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 50); }, [open]);

  if (!root?.assistant || pathname.startsWith("/pay/")) return null;

  async function send(question: string) {
    const q = question.trim().slice(0, 1000);
    if (!q || busy) return;
    const next: Msg[] = [...msgs, { role: "user", content: q }];
    setMsgs(next);
    setText("");
    setBusy(true);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ page: pathname, messages: next.filter((m) => !m.error).map(({ role, content }) => ({ role, content })) }),
      });
      const r = (await res.json()) as Reply;
      if (r.ok) setMsgs([...next, { role: "assistant", content: r.text, links: r.links }]);
      else {
        const key = r.reason === "limit" ? (r.signedIn ? "assistant.err_limit_user" : "assistant.err_limit_visitor")
          : r.reason === "budget" || r.reason === "off" || r.reason === "setup" ? "assistant.err_off" : "assistant.err_busy";
        setMsgs([...next, { role: "assistant", content: tx(key) ?? "", error: true }]);
      }
    } catch {
      setMsgs([...next, { role: "assistant", content: tx("assistant.err_busy") ?? "", error: true }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="print:hidden">
      {!open && (
        <button type="button" onClick={() => setOpen(true)} aria-label={t("assistant.open")}
          className="fixed bottom-20 end-4 z-40 md:bottom-4 flex items-center gap-2 rounded-full bg-brand-700 px-4 py-3 font-semibold text-white shadow-lg ring-4 ring-white/70 hover:bg-brand-600">
          <span aria-hidden="true" className="text-xl">💬</span>
          <span className="hidden sm:inline">{t("assistant.button")}</span>
        </button>
      )}

      {open && (
        <section role="dialog" aria-label={t("assistant.title")}
          className="fixed inset-x-2 bottom-2 z-50 flex max-h-[85vh] flex-col overflow-hidden rounded-3xl border border-brand-100 bg-white shadow-2xl sm:inset-x-auto sm:end-4 sm:bottom-4 sm:w-[24rem]">
          <header className="flex items-center gap-3 bg-brand-700 px-4 py-3 text-white">
            <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-full bg-gold-400 text-lg">✨</span>
            <div className="min-w-0 flex-1">
              <p className="font-bold">{t("assistant.title")}</p>
              <p className="text-xs opacity-80">{t("assistant.subtitle")}</p>
            </div>
            {msgs.length > 0 && (
              <button type="button" onClick={() => setMsgs([])} className="rounded-full px-2 py-1 text-xs font-semibold hover:bg-white/10">{t("assistant.new_chat")}</button>
            )}
            <button type="button" onClick={() => setOpen(false)} aria-label={t("assistant.close")} className="rounded-full px-2 text-2xl leading-none hover:bg-white/10">×</button>
          </header>

          <div ref={list} className="flex-1 space-y-3 overflow-y-auto bg-cream/60 p-4 text-sm" aria-live="polite">
            <div className="rounded-2xl rounded-ss-md bg-white p-3 text-ink shadow-sm">
              <p>{t("assistant.welcome")}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {SUGGESTIONS.map((k) => (
                  <button key={k} type="button" onClick={() => send(tx(k) ?? "")} disabled={busy}
                    className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-100">{tx(k)}</button>
                ))}
              </div>
            </div>
            {msgs.map((m, i) => (
              <Fragment key={i}>
                <div className={m.role === "user" ? "ms-8 rounded-2xl rounded-se-md bg-brand-700 p-3 text-white" : `me-4 rounded-2xl rounded-ss-md p-3 shadow-sm ${m.error ? "bg-gold-50 text-gold-900" : "bg-white text-ink"}`}>
                  {m.role === "user" ? <p className="whitespace-pre-line break-words">{m.content}</p> : <Rich text={m.content} />}
                </div>
                {m.links && m.links.length > 0 && (
                  <ul className="me-4 space-y-1.5">
                    {m.links.map((l) => (
                      <li key={l.url}>
                        <a href={l.url} className="flex items-center gap-2 rounded-xl bg-white p-2 ring-1 ring-brand-100 hover:ring-brand-400">
                          {l.image ? <img src={l.image} alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded-lg object-cover" /> : <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-cream">🛍️</span>}
                          <span className="min-w-0">
                            <span className="block truncate font-semibold text-ink">{l.title}</span>
                            {l.subtitle && <span className="block truncate text-xs text-slate-600">{l.subtitle}</span>}
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </Fragment>
            ))}
            {busy && (
              <div className="me-4 inline-flex gap-1 rounded-2xl bg-white p-3 shadow-sm" aria-label={t("assistant.thinking")}>
                {[0, 1, 2].map((d) => <span key={d} className="h-2 w-2 animate-bounce rounded-full bg-brand-500" style={{ animationDelay: `${d * 0.15}s` }} />)}
              </div>
            )}
          </div>

          <form className="border-t border-brand-100 p-3" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
            <div className="flex items-end gap-2">
              <label htmlFor="assistant-q" className="sr-only">{t("assistant.placeholder")}</label>
              <textarea id="assistant-q" ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={1000}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text); } }}
                placeholder={t("assistant.placeholder")}
                className="max-h-28 min-h-[2.5rem] flex-1 resize-none rounded-2xl border border-brand-200 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none" />
              <button disabled={busy || !text.trim()} aria-label={t("assistant.send")}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-700 text-white disabled:opacity-40">
                <span aria-hidden="true" className="rtl:rotate-180">➤</span>
              </button>
            </div>
            <p className="mt-1.5 text-[11px] leading-tight text-slate-500">{t("assistant.disclaimer")}</p>
          </form>
        </section>
      )}
    </div>
  );
}
