import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/signup";
import { AuthShell } from "../components/AuthShell";
import { FormField } from "../components/FormField";
import { LANGUAGES, readSignUpForm, type FieldErrors } from "../modules/auth/validation";
import { useLocale, useT, useTx } from "../i18n/useT";
import { localeCookieHeader } from "../modules/i18n/locale.server";
import { getSessionUser } from "../modules/auth/session.server";
import { clearRefCookieHeader, getInviterName, readRefCookie } from "../modules/referrals/referrals.server";
import { isAuthRateLimited } from "../lib/rate-limit.server";
import { GoogleButton } from "../components/GoogleButton";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Create your account — Marzeneb" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user, headers, supabase } = await getSessionUser(request);
  if (user) throw redirect("/account", { headers });
  // Invited by a friend? (code remembered from their /r/… link)
  const inviterName = await getInviterName(supabase, readRefCookie(request));
  return data({ inviterName }, { headers });
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const { values, errors } = readSignUpForm(form);
  if (Object.keys(errors).length) {
    return data({ status: "error" as const, errors, email: values.email }, { status: 400 });
  }

  if (await isAuthRateLimited(request, "signup")) {
    return data({ status: "error" as const, errors: { form: "err.rate_limited" }, email: values.email }, { status: 429 });
  }

  const { supabase, headers } = await getSessionUser(request);
  const origin = new URL(request.url).origin;

  const { data: result, error } = await supabase.auth.signUp({
    email: values.email,
    password: values.password,
    options: {
      // Saved into the profile automatically by our database trigger.
      data: {
        display_name: values.displayName,
        preferred_language: values.language,
        adult_confirmed: true,
        // Links the new account to the friend who invited them (checked by the database)
        referral_code: readRefCookie(request),
      },
      emailRedirectTo: `${origin}/auth/confirm?next=/account`,
    },
  });

  if (error) {
    const message = /rate limit/i.test(error.message)
      ? "err.signup_rate"
      : /not authorized/i.test(error.message)
        ? "err.signup_team_only"
        : /password/i.test(error.message)
          ? "err.signup_weak_password"
          : "err.signup_failed";
    return data({ status: "error" as const, errors: { form: message }, email: values.email }, { status: 400, headers });
  }

  headers.append("Set-Cookie", clearRefCookieHeader()); // used once
  headers.append("Set-Cookie", localeCookieHeader(values.language, request)); // show the chosen language

  // If email confirmation is OFF, the user is signed in immediately.
  if (result.session) {
    throw redirect("/account", { headers });
  }

  // Otherwise ask them to check their inbox. (We show the same message even
  // if the email already exists, so attackers can't discover who has an account.)
  return data({ status: "check-email" as const, errors: {} as FieldErrors, email: values.email }, { headers });
}

export default function SignUp({ actionData, loaderData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const busy = navigation.state === "submitting";
  const errors: FieldErrors = actionData?.errors ?? {};
  const t = useT();
  const tx = useTx();
  const locale = useLocale();

  if (actionData?.status === "check-email") {
    return (
      <AuthShell title={t("signup.check_title")} subtitle={t("signup.check_subtitle", { email: actionData.email })}>
        <p className="text-sm text-slate-600">
          {t("signup.check_body")}
        </p>
        <a href="/login" className="mt-6 inline-block font-semibold text-brand-700">
          {t("signup.go_sign_in")} <span aria-hidden="true" className="inline-block rtl:rotate-180">→</span>
        </a>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t("signup.title")} subtitle={t("signup.subtitle")}>
      {loaderData?.inviterName && (
        <p className="mb-4 rounded-xl bg-gold-50 p-3 text-sm text-gold-900 ring-1 ring-gold-200">
          {t("signup.invited", { name: loaderData.inviterName })}
        </p>
      )}
      {errors.form && (
        <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {tx(errors.form)}
        </p>
      )}
      <GoogleButton next="/account" />
      <Form method="post" className="space-y-4" noValidate>
        <FormField label={t("signup.name")} name="displayName" autoComplete="name" required error={tx(errors.displayName)} />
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
          autoComplete="new-password"
          required
          error={tx(errors.password)}
          hint={t("signup.password_hint")}
        />

        <div>
          <label htmlFor="language" className="block text-sm font-medium text-ink">
            {t("signup.language")}
          </label>
          <select
            id="language"
            name="language"
            defaultValue={locale}
            key={locale}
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
          <label className="flex items-start gap-3 text-sm text-ink">
            <input type="checkbox" name="adult" value="yes" className="mt-0.5 h-4 w-4 accent-brand-700" />
            <span>{t("signup.adult")}</span>
          </label>
          {errors.adult && <p className="mt-1 text-xs text-red-700">{tx(errors.adult)}</p>}
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
        >
          {busy ? t("signup.busy") : t("signup.submit")}
        </button>
      </Form>
      <p className="mt-6 text-center text-sm text-slate-600">
        {t("signup.have_account")}{" "}
        <a href="/login" className="font-semibold text-brand-700">
          {t("login.submit")}
        </a>
      </p>
    </AuthShell>
  );
}
