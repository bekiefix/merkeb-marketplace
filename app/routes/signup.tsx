import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/signup";
import { AuthShell } from "../components/AuthShell";
import { FormField } from "../components/FormField";
import { LANGUAGES, readSignUpForm, type FieldErrors } from "../modules/auth/validation";
import { getSessionUser } from "../modules/auth/session.server";
import { clearRefCookieHeader, getInviterName, readRefCookie } from "../modules/referrals/referrals.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Create your account — Merkeb" }];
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
      ? "Too many sign-up emails were sent recently. Please wait and try again later."
      : /not authorized/i.test(error.message)
        ? "During testing, Supabase only sends emails to your own team's addresses. Use your own email."
        : /password/i.test(error.message)
          ? "That password isn't strong enough. Try a longer one."
          : "We couldn't create your account. Please try again.";
    return data({ status: "error" as const, errors: { form: message }, email: values.email }, { status: 400, headers });
  }

  headers.append("Set-Cookie", clearRefCookieHeader()); // used once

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

  if (actionData?.status === "check-email") {
    return (
      <AuthShell title="Check your email" subtitle={`We sent a confirmation link to ${actionData.email}.`}>
        <p className="text-sm text-slate-600">
          Open the email and tap the link to activate your Merkeb account. The link works best in this same browser.
        </p>
        <a href="/login" className="mt-6 inline-block font-semibold text-brand-700">
          Go to sign in →
        </a>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Create your Merkeb account" subtitle="One account to buy and sell. Free forever.">
      {loaderData?.inviterName && (
        <p className="mb-4 rounded-xl bg-gold-50 p-3 text-sm text-gold-900 ring-1 ring-gold-200">
          🎁 <strong>{loaderData.inviterName}</strong> invited you! Sign up, and after your first order of 300 birr or more you
          both get a <strong>100-birr reward</strong>.
        </p>
      )}
      {errors.form && (
        <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {errors.form}
        </p>
      )}
      <Form method="post" className="space-y-4" noValidate>
        <FormField label="Your name" name="displayName" autoComplete="name" required error={errors.displayName} />
        <FormField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={actionData?.email}
          error={errors.email}
        />
        <FormField
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          error={errors.password}
          hint="At least 10 characters, with uppercase, lowercase and a number."
        />

        <div>
          <label htmlFor="language" className="block text-sm font-medium text-ink">
            Preferred language
          </label>
          <select
            id="language"
            name="language"
            defaultValue="en"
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
            <span>I confirm that I am 18 years or older and agree to Merkeb's terms of service.</span>
          </label>
          {errors.adult && <p className="mt-1 text-xs text-red-700">{errors.adult}</p>}
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
        >
          {busy ? "Creating account…" : "Create account"}
        </button>
      </Form>
      <p className="mt-6 text-center text-sm text-slate-600">
        Already have an account?{" "}
        <a href="/login" className="font-semibold text-brand-700">
          Sign in
        </a>
      </p>
    </AuthShell>
  );
}
