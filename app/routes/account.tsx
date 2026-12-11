import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/account";
import { profileImageUrl } from "../modules/profiles/photos.server";
import { Avatar } from "../components/Avatar";
import { Columns } from "../components/charts";
import { ActivityList, DashHeader, MetricCards, Panel, TodoList, type Todo } from "../components/DashboardWidgets";
import { formatMoney } from "../lib/money";
import { useLocale, useT } from "../i18n/useT";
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

  const since = new Date(Date.now() - 29 * 86400000);
  const [roles, { data: pub }, { data: orders }, { data: parts }, { count: saved }, { data: unread }] = await Promise.all([
    getStaffRoles(supabase, user.id),
    supabase.from("public_profiles").select("avatar_path").eq("user_id", user.id).maybeSingle(),
    supabase.from("orders").select("id, order_number, status, total_minor, created_at").eq("buyer_id", user.id).order("created_at", { ascending: false }).limit(60),
    supabase.from("seller_orders").select("order_id, order_number, status, stores(name), orders!inner(buyer_id)").eq("orders.buyer_id", user.id)
      .in("status", ["awaiting_payment", "paid", "processing", "shipped", "delivered"]).order("created_at", { ascending: false }).limit(20),
    supabase.from("wishlist_items").select("listing_id", { count: "exact", head: true }).eq("user_id", user.id),
    supabase.rpc("unread_conversation_count"),
  ]);
  type O = { id: string; order_number: string; status: string; total_minor: number; created_at: string };
  type P = { order_id: string; order_number: string; status: string; stores: { name: string } | null };
  const list = ((orders as O[] | null) ?? []).map((o) => ({ ...o, total_minor: Number(o.total_minor) }));
  const recent30 = list.filter((o) => new Date(o.created_at) >= since && o.status !== "cancelled" && o.status !== "pending_payment" && o.status !== "expired");
  // Orders per day for the last 30 days
  const days = Array.from({ length: 30 }, (_, i) => new Date(since.getTime() + i * 86400000).toISOString().slice(0, 10));
  const series = days.map((d) => ({ x: d.slice(5), y: recent30.filter((o) => o.created_at.slice(0, 10) === d).length }));
  const open = (parts as unknown as P[] | null) ?? [];
  const overview = {
    ordersActive: open.filter((p) => ["paid", "processing", "shipped"].includes(p.status)).length,
    saved: saved ?? 0,
    unread: typeof unread === "number" ? unread : 0,
    spent30: recent30.reduce((n, o) => n + o.total_minor, 0),
    series,
    toPay: open.filter((p) => p.status === "awaiting_payment").slice(0, 3).map((p) => ({ id: p.order_id, code: p.order_number })),
    toConfirm: open.filter((p) => p.status === "shipped" || p.status === "delivered").slice(0, 3).map((p) => ({ id: p.order_id, code: p.order_number })),
    recent: list.slice(0, 6),
    stores: Object.fromEntries(open.map((p) => [p.order_id, p.stores?.name ?? ""])),
  };

  return data(
    { email: user.email, profile, roles, profileError: error ? error.message : null, avatarUrl: profileImageUrl((pub?.avatar_path as string | null | undefined) ?? null), overview },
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
  const { email, profile, roles, profileError, avatarUrl, overview: ov } = loaderData;
  const t = useT();
  const locale = useLocale();
  const money = (m: number) => formatMoney({ amountMinor: m, currency: "ETB" }, locale);
  const todos: Todo[] = [
    ...ov.toPay.map((o) => ({ label: t("dash.todo_pay", { code: o.code }), href: `/orders/${o.id}`, icon: "💳", urgent: true })),
    ...ov.toConfirm.map((o) => ({ label: t("dash.todo_confirm", { code: o.code }), href: `/orders/${o.id}`, icon: "📬" })),
    ...(ov.unread > 0 ? [{ label: t("dash.todo_messages", { count: ov.unread }), href: "/messages", icon: "💬", count: ov.unread }] : []),
    ...(!avatarUrl ? [{ label: t("dash.todo_photo"), href: "/account/profile", icon: "📷" }] : []),
  ];
  const navigation = useNavigation();
  const busyIntent = navigation.state !== "idle" ? navigation.formData?.get("intent") : null;
  const errors: ProfileErrors = actionData?.errors ?? {};
  const isSeller = profile?.active_mode === "seller";

  return (
    <div className="flex flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-6 sm:px-6 lg:py-8">
        <DashHeader
          title={t("dash.hello", { name: (profile?.display_name ?? "").split(" ")[0] || "👋" })}
          subtitle={email ?? undefined}
          actions={<a href="/search?q=" className="rounded-full bg-gold-400 px-5 py-2.5 text-sm font-semibold text-ink shadow-sm hover:bg-gold-300">🛍️ {t("dash.back_market")}</a>}
        />
        {roles.length > 0 && (
          <p className="flex flex-wrap gap-2">
            {roles.map((role) => <span key={role} className="rounded-full bg-gold-100 px-3 py-1 text-xs font-bold uppercase text-gold-900">{role}</span>)}
          </p>
        )}

        <MetricCards items={[
          { label: t("dash.orders_active"), value: String(ov.ordersActive), icon: "🚚", tone: "blue", href: "/orders" },
          { label: t("dash.spent_30"), value: money(ov.spent30), icon: "💳", tone: "green" },
          { label: t("dash.saved_items"), value: String(ov.saved), icon: "♡", tone: "red", href: "/wishlist" },
          { label: t("dash.unread"), value: String(ov.unread), icon: "💬", tone: "gold", href: "/messages" },
        ]} />

        <div className="grid gap-6 lg:grid-cols-3">
          <Panel title={t("dash.spending_chart")} className="lg:col-span-2">
            <Columns rows={ov.series} format={(n) => String(n)} label={t("dash.orders_count")} height={170} />
          </Panel>
          <Panel title={t("dash.todo")}><TodoList items={todos} /></Panel>
        </div>

        <Panel title={t("dash.recent")} action={{ href: "/orders", label: t("dash.see_all") }}>
          <ActivityList empty={t("orders.empty")}
            items={ov.recent.map((o) => ({
              icon: "📦", title: `${o.order_number}${ov.stores[o.id] ? ` · ${ov.stores[o.id]}` : ""}`,
              sub: new Date(o.created_at).toLocaleDateString(locale, { dateStyle: "medium" }), status: o.status, right: money(o.total_minor), href: `/orders/${o.id}`,
            }))} />
        </Panel>

        <section className="max-w-3xl pt-4">
          <h2 className="text-xl font-bold text-ink">⚙️ {t("dash.settings")}</h2>
          <div className="mt-3 flex items-center gap-4">
            <a href="/account/profile" title="Change profile photo" className="relative">
              <Avatar name={profile?.display_name ?? "Me"} url={avatarUrl} size={56} />
              <span className="absolute -bottom-1 -end-1 rounded-full bg-white px-1 text-xs shadow" aria-hidden="true">📷</span>
            </a>
            <p className="text-sm text-slate-600">{email}</p>
          </div>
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
          <a href="/account-deletion" className="text-sm font-semibold text-red-700 hover:underline">
            {t("legal.deletion_title")}
          </a>
        </div>
        </section>
      </main>
    </div>
  );
}
