import { data, Form, redirect, useNavigation, useSearchParams } from "react-router";
import type { Route } from "./+types/login";
import { AuthShell } from "../components/AuthShell";
import { FormField } from "../components/FormField";
import { readSignInForm, safeRedirectPath, type FieldErrors } from "../modules/auth/validation";
import { getSessionUser } from "../modules/auth/session.server";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Sign in — Merkeb" }];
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

  const { supabase, headers } = await getSessionUser(request);
  const { error } = await supabase.auth.signInWithPassword({ email: values.email, password: values.password });

  if (error) {
    const message = /email not confirmed/i.test(error.message)
      ? "Please confirm your email first. Check your inbox for the link."
      : /rate limit|too many/i.test(error.message)
        ? "Too many attempts. Please wait a few minutes and try again."
        : "Email or password is incorrect."; // same message for both → no hints for attackers
    return data({ errors: { form: message }, email: values.email }, { status: 400, headers });
  }

  throw redirect(safeRedirectPath(form.get("redirectTo")), { headers });
}

export default function Login({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const busy = navigation.state === "submitting";
  const errors: FieldErrors = actionData?.errors ?? {};
  const confirmed = searchParams.get("confirmed") === "1";
  const confirmFailed = searchParams.get("error") === "confirm";

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to buy, sell and manage your orders.">
      {confirmed && (
        <p className="mb-4 rounded-xl bg-brand-50 p-3 text-sm text-brand-800">Your email is confirmed. Please sign in.</p>
      )}
      {confirmFailed && (
        <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          That confirmation link is invalid or expired. Try signing in, or sign up again.
        </p>
      )}
      {errors.form && (
        <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {errors.form}
        </p>
      )}
      <Form method="post" className="space-y-4" noValidate>
        <input type="hidden" name="redirectTo" value={searchParams.get("redirectTo") ?? "/account"} />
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
          autoComplete="current-password"
          required
          error={errors.password}
        />
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
        >
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </Form>
      <p className="mt-6 text-center text-sm text-slate-600">
        New to Merkeb?{" "}
        <a href="/signup" className="font-semibold text-brand-700">
          Create an account
        </a>
      </p>
    </AuthShell>
  );
}
