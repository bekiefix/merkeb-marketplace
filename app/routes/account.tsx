import { data, Form } from "react-router";
import type { Route } from "./+types/account";
import { SiteHeader } from "../components/SiteHeader";
import { requireUser } from "../modules/auth/session.server";
import { LANGUAGES } from "../modules/auth/validation";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Your account — Merkeb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);

  // Row-level security guarantees this only ever returns YOUR profile.
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("display_name, preferred_language, active_mode, adult_confirmed_at, created_at")
    .eq("id", user.id)
    .maybeSingle();

  return data(
    { email: user.email, profile, profileError: error ? error.message : null },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export default function Account({ loaderData }: Route.ComponentProps) {
  const { email, profile, profileError } = loaderData;
  const language = LANGUAGES.find((l) => l.code === profile?.preferred_language)?.label ?? "—";
  const name = profile?.display_name ?? "there";

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName: profile?.display_name ?? email ?? "Account" }} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12">
        <p className="text-sm font-semibold uppercase tracking-wider text-gold-700">Your account</p>
        <h1 className="mt-2 text-3xl font-bold text-ink">Hello, {name} 👋</h1>

        {profileError && (
          <p className="mt-6 rounded-xl bg-red-50 p-4 text-sm text-red-800">
            Couldn't load your profile: {profileError}
          </p>
        )}
        {!profile && !profileError && (
          <p className="mt-6 rounded-xl bg-gold-100 p-4 text-sm text-gold-900">
            No profile found. Was migration 0001 run before this account was created?
          </p>
        )}

        {profile && (
          <dl className="mt-8 grid gap-4 rounded-2xl border border-brand-100 bg-white p-6 sm:grid-cols-2">
            <div>
              <dt className="text-xs uppercase tracking-wide text-slate-500">Email</dt>
              <dd className="mt-1 font-medium text-ink">{email}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-slate-500">Language</dt>
              <dd className="mt-1 font-medium text-ink">{language}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-slate-500">Current mode</dt>
              <dd className="mt-1 font-medium capitalize text-ink">{profile.active_mode}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-slate-500">Age confirmed (18+)</dt>
              <dd className="mt-1 font-medium text-ink">{profile.adult_confirmed_at ? "Yes ✅" : "Not yet"}</dd>
            </div>
          </dl>
        )}

        <Form method="post" action="/logout" className="mt-8">
          <button
            type="submit"
            className="rounded-full border border-brand-700 px-6 py-2.5 font-semibold text-brand-700 hover:bg-brand-50"
          >
            Sign out
          </button>
        </Form>
      </main>
    </div>
  );
}
