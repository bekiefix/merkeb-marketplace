import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/admin.assistant";
import { SiteHeader } from "../components/SiteHeader";
import { AdminShell } from "../components/AdminShell";
import { getHeaderUser } from "../modules/auth/session.server";
import { adminErrorText, requireStaff } from "../modules/admin/admin.server";
import { getAnthropicKey } from "../modules/assistant/assistant.server";
import { askClaude, systemPrompt, TOOLS } from "../modules/assistant/claude";
import { getServerSecret, serverSecretWorks } from "../modules/payments/gateways.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "AI assistant — Marzeneb staff" }, { name: "robots", content: "noindex" }];
}

const MODELS = [
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 — fast and lowest cost (recommended)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 — smarter, costs more" },
];

type Settings = {
  enabled: boolean; model: string; visitor_daily_limit: number; user_daily_limit: number; monthly_budget_cents: number;
  input_usd_per_mtok: number; output_usd_per_mtok: number; knowledge: string; updated_at: string;
};
type Usage = { month: string; questions: number; input_tokens: number; output_tokens: number; cost_microusd: number };

export async function loader({ request }: Route.LoaderArgs) {
  const { roles, headers } = await requireStaff(request, ["admin"]);
  const { headerUser, supabase } = await getHeaderUser(request);
  const [{ data: s }, { data: usage }, secretOk] = await Promise.all([
    supabase.from("assistant_settings").select("*").maybeSingle(),
    supabase.from("assistant_usage").select("*").order("month", { ascending: false }).limit(6),
    serverSecretWorks(),
  ]);
  return data(
    {
      headerUser, roles, secretOk, keySet: Boolean(getAnthropicKey()),
      settings: s ? ({ ...s, input_usd_per_mtok: Number(s.input_usd_per_mtok), output_usd_per_mtok: Number(s.output_usd_per_mtok) } as Settings) : null,
      usage: ((usage as Usage[] | null) ?? []).map((u) => ({ ...u, input_tokens: Number(u.input_tokens), output_tokens: Number(u.output_tokens), cost_microusd: Number(u.cost_microusd) })),
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireStaff(request, ["admin"]);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const fail = (message: string) => data({ ok: false, message, answer: null as string | null }, { status: 400, headers });

  if (intent === "test") {
    // Try the assistant with the guide as it is saved (doesn't count towards limits)
    const key = getAnthropicKey();
    if (!key) return fail("Add the ANTHROPIC_API_KEY secret first.");
    const { data: s } = await supabase.from("assistant_settings").select("model, knowledge").maybeSingle();
    const q = String(form.get("question") ?? "").trim().slice(0, 500);
    const locale = String(form.get("locale") ?? "en");
    if (!q) return fail("Type a question.");
    try {
      const r = await askClaude({
        apiKey: key, model: (s?.model as string) ?? "claude-haiku-5-5", system: systemPrompt(locale, (s?.knowledge as string) ?? "", true, "/admin/assistant"),
        history: [{ role: "user", content: q }], tools: TOOLS, maxRounds: 0,
        runTool: async () => ({ text: "Search isn't available in the test box." }),
      });
      return data({ ok: true, message: `Test answer (${r.inputTokens} + ${r.outputTokens} tokens):`, answer: r.text }, { headers });
    } catch (err) {
      return fail(`The AI didn't answer: ${(err as Error).message}. Check the key and your Anthropic credit.`);
    }
  }

  if (intent !== "save") return fail("Unknown action.");
  const enabled = form.get("enabled") === "on";
  if (enabled && (!getAnthropicKey() || !getServerSecret())) return fail("Add the ANTHROPIC_API_KEY and PAYMENT_SERVER_SECRET secrets before switching the assistant on (see the steps below).");
  const num = (name: string) => Number(String(form.get(name) ?? "").replace(",", "."));
  const model = String(form.get("model") ?? "");
  if (!MODELS.some((m) => m.id === model)) return fail("Choose a model.");
  const { error } = await supabase.rpc("admin_update_assistant", {
    is_enabled: enabled, new_model: model,
    visitor_limit: Math.round(num("visitorLimit")), user_limit: Math.round(num("userLimit")),
    budget_cents: Math.round(num("budgetUsd") * 100),
    input_price: num("inputPrice"), output_price: num("outputPrice"),
    new_knowledge: String(form.get("knowledge") ?? "").slice(0, 40000),
    reason: String(form.get("reason") ?? ""),
  });
  if (error) return fail(error.message.includes("INVALID_SETTING") ? "Check the numbers (limits 0–1000 / 0–5000, budget and prices 0 or more)." : adminErrorText(error.message));
  return data({ ok: true, message: enabled ? "Saved. The 💬 button appears on the site within a minute." : "Saved. The assistant is off.", answer: null }, { headers });
}

export default function AdminAssistant({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, roles, settings, usage, keySet, secretOk } = loaderData;
  const busy = useNavigation().state === "submitting";
  const input = "mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm";
  const thisMonth = usage[0];
  const budgetUsd = (settings?.monthly_budget_cents ?? 0) / 100;
  const spentUsd = (thisMonth?.cost_microusd ?? 0) / 1_000_000;
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <AdminShell roles={roles} active="/admin/assistant" title="AI assistant">
        <h1 className="mt-4 text-2xl font-bold text-ink">✨ AI assistant</h1>
        <p className="max-w-3xl text-sm text-slate-600">
          A 💬 chat button on every page that answers questions about Marzeneb in English, Amharic, Afaan Oromo, Arabic and French,
          and finds products and stores. It answers from the guide below (edit it any time), uses Claude by Anthropic,
          and never sees orders, payments or passwords. Conversations are not stored — only counts and cost.
        </p>
        {actionData?.message && <p role={actionData.ok ? "status" : "alert"} className={`mt-4 max-w-3xl rounded-xl p-3 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{actionData.message}</p>}
        {actionData?.answer && <div className="mt-2 max-w-3xl whitespace-pre-line rounded-xl bg-white p-4 text-sm text-ink ring-1 ring-brand-100">{actionData.answer}</div>}

        <section className="mt-4 grid max-w-3xl gap-3 sm:grid-cols-3">
          <div className={`rounded-2xl p-4 text-sm ${keySet ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{keySet ? "✅ Anthropic key found" : "✗ ANTHROPIC_API_KEY missing"}</div>
          <div className={`rounded-2xl p-4 text-sm ${secretOk ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}>{secretOk ? "✅ Server secret set" : "✗ Server secret not set up"}</div>
          <div className="rounded-2xl bg-white p-4 text-sm ring-1 ring-brand-100">
            This month: <strong>{thisMonth?.questions ?? 0}</strong> questions · <strong>${spentUsd.toFixed(2)}</strong> of ${budgetUsd.toFixed(2)}
            <div className="mt-2 h-2 rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.min(100, budgetUsd ? (100 * spentUsd) / budgetUsd : 0)}%` }} /></div>
          </div>
        </section>

        {settings && (
          <Form method="post" className="mt-6 max-w-3xl space-y-4 rounded-2xl border border-brand-100 bg-white p-5 text-sm">
            <input type="hidden" name="intent" value="save" />
            <label className="flex items-center gap-2 text-base font-semibold text-ink"><input type="checkbox" name="enabled" defaultChecked={settings.enabled} className="h-5 w-5" /> Assistant on</label>
            <div>
              <label htmlFor="model" className="font-medium text-ink">Model</label>
              <select id="model" name="model" defaultValue={settings.model} className={input}>{MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div><label htmlFor="vl" className="font-medium text-ink">Questions per visitor per day</label><input id="vl" name="visitorLimit" type="number" min={0} max={1000} defaultValue={settings.visitor_daily_limit} className={input} /></div>
              <div><label htmlFor="ul" className="font-medium text-ink">Per signed-in user per day</label><input id="ul" name="userLimit" type="number" min={0} max={5000} defaultValue={settings.user_daily_limit} className={input} /></div>
              <div><label htmlFor="bu" className="font-medium text-ink">Monthly budget (US$)</label><input id="bu" name="budgetUsd" inputMode="decimal" defaultValue={budgetUsd} className={input} /></div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label htmlFor="ip" className="font-medium text-ink">Input price (US$ per million tokens)</label><input id="ip" name="inputPrice" inputMode="decimal" defaultValue={settings.input_usd_per_mtok} className={input} /></div>
              <div><label htmlFor="op" className="font-medium text-ink">Output price (US$ per million tokens)</label><input id="op" name="outputPrice" inputMode="decimal" defaultValue={settings.output_usd_per_mtok} className={input} /></div>
            </div>
            <p className="text-xs text-slate-500">Copy the prices for your model from the Anthropic pricing page; they are only used to estimate spending and stop at your budget. Anthropic's own spend limit (console → Limits) is a second safety net.</p>
            <div>
              <label htmlFor="kn" className="font-medium text-ink">Guide the assistant answers from (English is fine — it answers in each person's language)</label>
              <textarea id="kn" name="knowledge" rows={18} maxLength={40000} defaultValue={settings.knowledge} className={`${input} font-mono text-xs`} />
              <p className="text-xs text-slate-500">Update it when rules change (fees, delivery, how to apply). Don't put secrets or private data here.</p>
            </div>
            <div><label htmlFor="rs" className="font-medium text-ink">Reason for the change</label><input id="rs" name="reason" required minLength={5} className={input} /></div>
            <button disabled={busy} className="rounded-full bg-brand-700 px-6 py-2 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">Save</button>
          </Form>
        )}

        <Form method="post" className="mt-6 max-w-3xl space-y-2 rounded-2xl border border-brand-100 bg-white p-5 text-sm">
          <input type="hidden" name="intent" value="test" />
          <h2 className="text-lg font-bold text-ink">Try it</h2>
          <div className="flex flex-wrap gap-2">
            <input name="question" placeholder="e.g. እንዴት ሻጭ እሆናለሁ?" className="min-w-0 flex-1 rounded-xl border border-brand-200 px-3 py-2" />
            <select name="locale" defaultValue="am" className="rounded-xl border border-brand-200 px-2">
              <option value="en">English</option><option value="am">Amharic</option><option value="om">Afaan Oromo</option><option value="ar">Arabic</option><option value="fr">French</option>
            </select>
            <button disabled={busy} className="rounded-full bg-gold-400 px-5 py-2 font-semibold text-ink">Ask</button>
          </div>
          <p className="text-xs text-slate-500">Uses the saved guide. Each test costs a little.</p>
        </Form>

        <section className="mt-6 max-w-3xl rounded-2xl bg-cream p-5 text-sm text-slate-700">
          <h2 className="font-bold text-ink">Setup</h2>
          <ol className="mt-2 list-decimal space-y-1 ps-5">
            <li>Create an account at console.anthropic.com, add credit, and set a monthly spend limit (Settings → Limits).</li>
            <li>API keys → Create key. Copy it (it's shown once). <strong>Don't paste it in chat or email.</strong></li>
            <li>In PowerShell: <code className="rounded bg-white px-1">npx wrangler secret put ANTHROPIC_API_KEY</code> and paste the key. For your computer, add it to <code className="rounded bg-white px-1">.dev.vars</code>.</li>
            <li>The server secret (PAYMENT_SERVER_SECRET) must be set up too — the same one used for online payments (owner's guide, section 9).</li>
            <li>Tick "Assistant on", save, and try it with the 💬 button.</li>
          </ol>
        </section>

        {usage.length > 0 && (
          <section className="mt-6 max-w-3xl">
            <h2 className="font-bold text-ink">Usage by month</h2>
            <table className="mt-2 w-full rounded-2xl bg-white text-sm ring-1 ring-brand-100">
              <thead className="bg-cream text-xs text-slate-600"><tr><th className="px-3 py-2 text-start">Month</th><th className="px-3 py-2 text-end">Questions</th><th className="px-3 py-2 text-end">Tokens in / out</th><th className="px-3 py-2 text-end">Estimated cost</th></tr></thead>
              <tbody className="divide-y divide-brand-50">
                {usage.map((u) => (
                  <tr key={u.month}><td className="px-3 py-2">{u.month.slice(0, 7)}</td><td className="px-3 py-2 text-end">{u.questions}</td><td className="px-3 py-2 text-end">{u.input_tokens.toLocaleString("en")} / {u.output_tokens.toLocaleString("en")}</td><td className="px-3 py-2 text-end">${(u.cost_microusd / 1_000_000).toFixed(2)}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </AdminShell>
    </div>
  );
}
