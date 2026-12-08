import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/account";
import { profileImageUrl } from "../modules/profiles/photos.server";
import { Avatar } from "../components/Avatar";
import { SiteHeader } from "../components/SiteHeader";
import { FormField } from "../components/FormField";
import { requireUser } from "../modules/auth/session.server";
import { getStaffRoles } from "../modules/auth/roles.server";
import { LANGUAGES } from "../modules/auth/validation";
import { readMode, readProfileForm, type ProfileErrors } from "../modules/auth/profile";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Your account — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const PRIVATE = { "Cache-Control": "private, no-store" };

export async function loader({ request }: Route.LoaderArgs) {
  const { user, supabase, headers } = await requireUser(request);

  // Row-level security guarantees this only ever returns YOUR profile.
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("display_name, phone, preferred_language, active_mode, adult_confirmed_at")
    .eq("id", user.id)
    .maybeSingle();

  const [roles, { data: pub }] = await Promise.all([
    getStaffRoles(supabase, user.id),
    supabase.from("public_profiles").select("avatar_path").eq("user_id", user.id).maybeSingle(),
  ]);

  return data(
    { email: user.email, profile, roles, profileError: error ? error.message : null, avatarUrl: profileImageUrl((pub?.avatar_path as string | null | undefined) ?? null) },
    { headers: { ...Object.fromEntries(headers), ...PRIVATE } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { user, supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "switch-mode") {
    const mode = readMode(form);
    if (!mode) return data({ ok: false, message: "Unknown mode.", errors: {} as ProfileErrors }, { status: 400, headers });
    const { error } = await supabase.from("profiles").update({ active_mode: mode }).eq("id", user.id);
    return data(
      error
        ? { ok: false, message: "Couldn't switch mode. Please try again.", errors: {} as ProfileErrors }
        : { ok: true, message: mode === "seller" ? "You're now in seller mode." : "You're now in buyer mode.", errors: {} as ProfileErrors },
      { headers },
    );
  }

  if (intent === "update-profile") {
    const { values, errors } = readProfileForm(form);
    if (Object.keys(errors).length) {
      return data({ ok: false, message: "Please fix the highlighted fields.", errors }, { status: 400, headers });
    }
    const { error } = await supabase.from("profiles").update(values).eq("id", user.id);
    return data(
      error
        ? { ok: false, message: "Couldn't save your profile. Please try again.", errors: {} as ProfileErrors }
        : { ok: true, message: "Profile saved.", errors: {} as ProfileErrors },
      { headers },
    );
  }

  return data({ ok: false, message: "Unknown action.", errors: {} as ProfileErrors }, { status: 400, headers });
}

export default function Account({ loaderData, actionData }: Route.ComponentProps) {
  const { email, profile, roles, profileError, avatarUrl } = loaderData;
  const navigation = useNavigation();
  const busyIntent = navigation.state !== "idle" ? navigation.formData?.get("intent") : null;
  const errors: ProfileErrors = actionData?.errors ?? {};
  const isSeller = profile?.active_mode === "seller";

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={{ displayName: profile?.display_name ?? email ?? "Account" }} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12">
        <p className="text-sm font-semibold uppercase tracking-wider text-gold-700">Your account</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-4">
            <a href="/account/profile" title="Change profile photo" className="relative">
              <Avatar name={profile?.display_name ?? "Me"} url={avatarUrl} size={64} />
              <span className="absolute -bottom-1 -end-1 rounded-full bg-white px-1 text-xs shadow" aria-hidden="true">📷</span>
            </a>
            <h1 className="text-3xl font-bold text-ink">Hello, {profile?.display_name ?? "there"} 👋</h1>
          </div>
          {roles.map((role) => (
            <span key={role} className="rounded-full bg-gold-100 px-3 py-1 text-xs font-bold uppercase text-gold-900">
              {role}
            </span>
          ))}
        </div>
        <p className="mt-1 text-sm text-slate-600">{email}</p>

        <nav className="mt-6 flex flex-wrap gap-2" aria-label="Shortcuts">
          <a href="/orders" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50">📦 My orders</a>
          <a href="/wishlist" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50">♡ Wishlist</a>
          <a href="/cart" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50">🛒 Cart</a>
          <a href="/account/referrals" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50">🎁 Invite friends</a>
          <a href="/account/profile" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50">🖼️ Profile & store photos</a>
          <a href="/disputes" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50">⚖️ Disputes</a>
          <a href="/help/tickets" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50">🛟 Support tickets</a>
          <a href="/courier" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-100 hover:bg-brand-50">🛵 Deliver with Marzeneb</a>
          {(roles.includes("support") || roles.includes("admin")) && (
            <a href="/admin/support" className="rounded-full bg-gold-400 px-4 py-2 text-sm font-semibold text-ink hover:bg-gold-300">🧑‍💼 Support queue (staff)</a>
          )}
        </nav>

        {actionData?.message && (
          <p
            role="status"
            className={`mt-6 rounded-xl p-4 text-sm ${actionData.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-800"}`}
          >
            {actionData.message}
          </p>
        )}
        {profileError && (
          <p className="mt-6 rounded-xl bg-red-50 p-4 text-sm text-red-800">Couldn't load your profile: {profileError}</p>
        )}
        {!profile && !profileError && (
          <p className="mt-6 rounded-xl bg-gold-100 p-4 text-sm text-gold-900">
            No profile found. Was migration 0001 run before this account was created?
          </p>
        )}

        {profile && (
          <>
            {/* ---------- Buyer / Seller mode ---------- */}
            <section className="mt-8 rounded-2xl border border-brand-100 bg-white p-6">
              <h2 className="text-lg font-bold text-ink">Mode</h2>
              <p className="mt-1 text-sm text-slate-600">
                One account does both. Switch to seller mode to open and manage your store.
              </p>
              <Form method="post" className="mt-4 inline-flex rounded-full bg-cream p-1">
                <input type="hidden" name="intent" value="switch-mode" />
                {(["buyer", "seller"] as const).map((mode) => {
                  const active = profile.active_mode === mode;
                  return (
                    <button
                      key={mode}
                      type="submit"
                      name="mode"
                      value={mode}
                      aria-pressed={active}
                      disabled={active || busyIntent === "switch-mode"}
                      className={`rounded-full px-6 py-2 text-sm font-semibold capitalize transition ${
                        active ? "bg-brand-700 text-white" : "text-brand-800 hover:bg-white"
                      }`}
                    >
                      {mode === "buyer" ? "🛍️ Buyer" : "🏪 Seller"}
                    </button>
                  );
                })}
              </Form>
              {isSeller && (
                <a
                  href="/seller"
                  className="mt-4 flex items-center justify-between rounded-xl bg-gold-50 p-4 text-sm font-semibold text-gold-900 hover:bg-gold-100"
                >
                  <span>🏪 Go to your seller dashboard</span>
                  <span aria-hidden="true">→</span>
                </a>
              )}
            </section>

            {/* ---------- Profile details ---------- */}
            <section className="mt-6 rounded-2xl border border-brand-100 bg-white p-6">
              <h2 className="text-lg font-bold text-ink">Profile details</h2>
              <Form method="post" className="mt-4 grid gap-4 sm:grid-cols-2" noValidate>
                <input type="hidden" name="intent" value="update-profile" />
                <FormField
                  label="Your name"
                  name="displayName"
                  defaultValue={profile.display_name ?? ""}
                  error={errors.displayName}
                />
                <FormField
                  label="Phone (optional)"
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  defaultValue={profile.phone ?? ""}
                  error={errors.phone}
                  hint="e.g. 0911234567"
                />
                <div>
                  <label htmlFor="language" className="block text-sm font-medium text-ink">
                    Preferred language
                  </label>
                  <select
                    id="language"
                    name="language"
                    defaultValue={profile.preferred_language}
                    className="mt-1 w-full rounded-xl border border-brand-200 bg-white px-4 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <p className="block text-sm font-medium text-ink">Age confirmed (18+)</p>
                  <p className="mt-3 text-sm">{profile.adult_confirmed_at ? "Yes ✅" : "Not yet"}</p>
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={busyIntent === "update-profile"}
                    className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
                  >
                    {busyIntent === "update-profile" ? "Saving…" : "Save changes"}
                  </button>
                </div>
              </Form>
            </section>
          </>
        )}

        <div className="mt-8 flex flex-wrap items-center gap-4">
          {roles.includes("admin") && (
            <a href="/admin" className="rounded-full bg-gold-400 px-6 py-2.5 font-semibold text-ink hover:bg-gold-300">
              Open admin area
            </a>
          )}
          {roles.includes("designer") && !roles.includes("admin") && (
            <a href="/admin/design" className="rounded-full bg-gold-400 px-6 py-2.5 font-semibold text-ink hover:bg-gold-300">
              🎨 Open site design
            </a>
          )}
          <Form method="post" action="/logout">
            <button
              type="submit"
              className="rounded-full border border-brand-700 px-6 py-2.5 font-semibold text-brand-700 hover:bg-brand-50"
            >
              Sign out
            </button>
          </Form>
        </div>
      </main>
    </div>
  );
}
