import { data, Form, redirect, useNavigation, useSearchParams } from "react-router";
import type { Route } from "./+types/login";
import { AuthShell } from "../components/AuthShell";
import { FormField } from "../components/FormField";
import { readSignInForm, safeRedirectPath, type FieldErrors } from "../modules/auth/validation";
import { getSessionUser } from "../modules/auth/session.server";
import { useT, useTx } from "../i18n/useT";
import { isLocale } from "../i18n/locales";
import { localeCookieHeader } from "../modules/i18n/locale.server";
import { isAuthRateLimited } from "../lib/rate-limit.server";
import { GoogleButton } from "../components/GoogleButton";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Sign in — Marzeneb" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user, headers } = await getSessionUser(request);
  if (user) throw redirect("/account", { headers });
  return data(null, { headers });
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const { values, errors } = readSignInForm(form);
  if (Object.keys(errors).length) {
    return data({ errors, email: values.email }, { status: 400 });
  }

  if (await isAuthRateLimited(request, "login", values.email)) {
    return data({ errors: { form: "err.rate_limited" }, email: values.email }, { status: 429 });
  }

  const { supabase, headers } = await getSessionUser(request);
  const { data: signIn, error } = await supabase.auth.signInWithPassword({ email: values.email, password: values.password });

  if (error) {
    const message = /email not confirmed/i.test(error.message)
      ? "err.email_unconfirmed"
      : /rate limit|too many/i.test(error.message)
        ? "err.rate_limited"
        : "err.login_failed"; // same message for both → no hints for attackers
    return data({ errors: { form: message }, email: values.email }, { status: 400, headers });
  }

  // Use the language saved in the person's profile from now on
  const { data: profile } = signIn.user
    ? await supabase.from("profiles").select("preferred_language").eq("id", signIn.user.id).maybeSingle()
    : { data: null };
  if (isLocale(profile?.preferred_language)) headers.append("Set-Cookie", localeCookieHeader(profile.preferred_language, request));

  throw redirect(safeRedirectPath(form.get("redirectTo")), { headers });
}

export default function Login({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const busy = navigation.state === "submitting";
  const errors: FieldErrors = actionData?.errors ?? {};
  const confirmed = searchParams.get("confirmed") === "1";
  const confirmFailed = searchParams.get("error") === "confirm";
  const googleFailed = searchParams.get("error") === "google";
  const facebookFailed = searchParams.get("error") === "facebook";
  const rateLimited = searchParams.get("error") === "rate";
  const t = useT();
  const tx = useTx();

  return (
    <AuthShell title={t("login.title")} subtitle={t("login.subtitle")}>
      {confirmed && (
        <p className="mb-4 rounded-xl bg-brand-50 p-3 text-sm text-brand-800">{t("login.confirmed")}</p>
      )}
      {confirmFailed && (
        <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {t("login.confirm_failed")}
        </p>
      )}
      {facebookFailed && <p role="alert" className="mt-6 rounded-xl bg-red-50 p-3 text-sm text-red-800">{t("login.facebook_failed")}</p>}
      {(googleFailed || rateLimited) && (
        <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {googleFailed ? t("login.google_failed") : t("err.rate_limited")}
        </p>
      )}
      <GoogleButton next={searchParams.get("redirectTo") ?? "/account"} />
      {errors.form && (
        <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {tx(errors.form)}
        </p>
      )}
      <Form method="post" className="space-y-4" noValidate>
        <input type="hidden" name="redirectTo" value={searchParams.get("redirectTo") ?? "/account"} />
        <FormField
          label={t("auth.email")}
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={actionData?.email}
          error={tx(errors.email)}
        />
        <FormField
          label={t("auth.password")}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          error={tx(errors.password)}
        />
        <p className="text-end text-sm">
          <a href="/forgot-password" className="font-semibold text-brand-700">{t("login.forgot")}</a>
        </p>
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
        >
          {busy ? t("login.busy") : t("login.submit")}
        </button>
      </Form>
      <p className="mt-6 text-center text-sm text-slate-600">
        {t("login.new")}{" "}
        <a href="/signup" className="font-semibold text-brand-700">
          {t("login.create")}
        </a>
      </p>
    </AuthShell>
  );
}
