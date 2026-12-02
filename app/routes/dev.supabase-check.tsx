// DEVELOPMENT-ONLY page: checks that Marzeneb can reach Supabase.
// Open http://localhost:5173/dev/supabase-check
// It never shows your full key.
import type { Route } from "./+types/dev.supabase-check";
import { createSupabaseServerClient, getSupabaseConfig } from "../lib/supabase.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Supabase connection check — Marzeneb (dev)" }, { name: "robots", content: "noindex" }];
}

type Check = { label: string; ok: boolean; detail: string };

/** Checks the key's shape without revealing it. */
function describeKey(key: string) {
  const problems: string[] = [];
  if (/\s/.test(key)) problems.push("it contains a space or line break");
  if (/["'`]/.test(key)) problems.push("it contains quote marks");
  if (!key.startsWith("sb_publishable_")) problems.push('it does not start with "sb_publishable_"');
  if (key.length < 40) problems.push(`it looks too short (${key.length} characters) — probably not fully copied`);
  return {
    summary: `starts with ${key.slice(0, 15)}… · ${key.length} characters · ends with …${key.slice(-3)}`,
    problems,
  };
}

export async function loader({ request }: Route.LoaderArgs) {
  if (import.meta.env.PROD) {
    throw new Response("Not found", { status: 404 });
  }

  const checks: Check[] = [];

  // 1. Settings present and well-formed?
  let config: ReturnType<typeof getSupabaseConfig> | null = null;
  try {
    config = getSupabaseConfig();
    const key = describeKey(config.publishableKey);
    const urlOk = /^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(config.url);
    const problems = [...key.problems, ...(urlOk ? [] : ["the URL should look like https://xxxx.supabase.co"])];
    checks.push({
      label: "Settings found in .dev.vars",
      ok: problems.length === 0,
      detail:
        `${new URL(config.url).hostname} · key ${key.summary}` +
        (problems.length ? ` — PROBLEM: ${problems.join("; ")}` : ""),
    });
  } catch (error) {
    checks.push({ label: "Settings found in .dev.vars", ok: false, detail: (error as Error).message });
  }

  if (config) {
    // 2. Real request through the official Supabase library.
    // We ask for a table that does not exist on purpose:
    //  - "table not found"  → Supabase ACCEPTED the key ✅
    //  - "Invalid API key" / 401 → key REJECTED ❌
    try {
      const { supabase } = createSupabaseServerClient(request);
      const { error, status } = await supabase.from("marzeneb_connection_test").select("*").limit(1);
      const message = error?.message ?? "";
      const rejected = status === 401 || status === 403 || /api key|jwt|unauthor/i.test(message);
      checks.push({
        label: "Supabase accepted the key",
        ok: !rejected && status !== 0,
        detail: rejected
          ? `Rejected (HTTP ${status}): ${message.slice(0, 160)}`
          : status === 0
            ? `No answer from Supabase: ${message.slice(0, 160)}`
            : `Accepted ✓ (HTTP ${status}${error ? ` — "${message.slice(0, 80)}", which is expected because the test table doesn't exist` : ""})`,
      });
    } catch (error) {
      checks.push({ label: "Supabase accepted the key", ok: false, detail: (error as Error).message });
    }

    // 3. Auth service reachable?
    try {
      const response = await fetch(`${config.url}/auth/v1/health`, {
        headers: { apikey: config.publishableKey },
      });
      const body = (await response.text()).slice(0, 160);
      checks.push({
        label: "Login service reachable",
        ok: response.ok,
        detail: response.ok ? `Healthy (HTTP ${response.status})` : `HTTP ${response.status}: ${body}`,
      });
    } catch (error) {
      checks.push({
        label: "Login service reachable",
        ok: false,
        detail: `Network error: ${(error as Error).message}`,
      });
    }
  }

  return { checks, allOk: checks.length === 3 && checks.every((c) => c.ok) };
}

export default function SupabaseCheck({ loaderData }: Route.ComponentProps) {
  const { checks, allOk } = loaderData;
  return (
    <main className="mx-auto max-w-xl px-4 py-16">
      <p className="text-sm font-semibold uppercase tracking-wider text-gold-700">Developer tools</p>
      <h1 className="mt-2 text-3xl font-bold text-ink">Supabase connection check</h1>

      <div
        className={`mt-6 rounded-2xl p-5 font-semibold ${
          allOk ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"
        }`}
      >
        {allOk ? "✅ Marzeneb is connected to Supabase." : "❌ Something needs fixing. See below."}
      </div>

      <ul className="mt-6 space-y-3">
        {checks.map((check) => (
          <li key={check.label} className="rounded-xl border border-brand-100 bg-white p-4">
            <p className="font-semibold text-ink">
              {check.ok ? "✅" : "❌"} {check.label}
            </p>
            <p className="mt-1 break-words text-sm text-slate-600">{check.detail}</p>
          </li>
        ))}
      </ul>

      <a href="/" className="mt-8 inline-block font-semibold text-brand-700">
        ← Back to homepage
      </a>
    </main>
  );
}
