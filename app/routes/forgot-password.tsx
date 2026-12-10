// "Forgot your password?" — sends a reset link by email.
// The answer is the same whether or not the email has an account, so nobody can
// use this page to find out who is registered.
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/forgot-password";
import { AuthShell } from "../components/AuthShell";
import { FormField } from "../components/FormField";
import { getSessionUser } from "../modules/auth/session.server";
import { isAuthRateLimited } from "../lib/rate-limit.server";
import { useT, useTx } from "../i18n/useT";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function meta({}: Route.MetaArgs) {
  return [{ title: "Reset your password — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user, headers } = await getSessionUser(request);
  if (user) throw redirect("/reset-password", { headers });
  return data(null, { headers });
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) {
    return data({ sent: false, error: "err.email_invalid", email }, { status: 400 });
  }
  if (await isAuthRateLimited(request, "reset", email)) {
    return data({ sent: false, error: "err.rate_limited", email }, { status: 429 });
  }
  const { supabase, headers } = await getSessionUser(request);
  const origin = new URL(request.url).origin;
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/confirm?next=/reset-password`,
  });
  if (error && /rate limit|too many/i.test(error.message)) {
    return data({ sent: false, error: "err.rate_limited", email }, { status: 429, headers });
  }
  // Any other error (including "no such user") gets the same answer.
  return data({ sent: true, error: null, email }, { headers });
}

export default function ForgotPassword({ actionData }: Route.ComponentProps) {
  const t = useT();
  const tx = useTx();
  const busy = useNavigation().state === "submitting";
  return (
    <AuthShell title={t("reset.request_title")} subtitle={t("reset.request_subtitle")}>
      {actionData?.sent ? (
        <p role="status" className="rounded-xl bg-brand-50 p-3 text-sm text-brand-800">{t("reset.request_sent")}</p>
      ) : (
        <Form method="post" className="space-y-4" noValidate>
          <FormField
            label={t("auth.email")}
            name="email"
            type="email"
            autoComplete="email"
            required
            defaultValue={actionData?.email}
            error={actionData?.error ? tx(actionData.error) : undefined}
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
          >
            {t("reset.request_submit")}
          </button>
        </Form>
      )}
      <p className="mt-6 text-center text-sm">
        <a href="/login" className="font-semibold text-brand-700">{t("login.submit")}</a>
      </p>
    </AuthShell>
  );
}
