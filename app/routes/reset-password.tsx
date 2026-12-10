// Choose a new password. Reached from the reset email (via /auth/confirm, which
// signs the person in for this one step) or by a signed-in person.
import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/reset-password";
import { AuthShell } from "../components/AuthShell";
import { FormField } from "../components/FormField";
import { requireUser } from "../modules/auth/session.server";
import { validatePassword } from "../modules/auth/validation";
import { useT, useTx } from "../i18n/useT";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Choose a new password — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headers } = await requireUser(request);
  return data(null, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const password = String(form.get("password") ?? "");
  const repeat = String(form.get("confirm") ?? "");
  const problem = validatePassword(password) ?? (password !== repeat ? "reset.mismatch" : undefined);
  if (problem) return data({ done: false, error: problem }, { status: 400, headers });
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return data({ done: false, error: "reset.failed" }, { status: 400, headers });
  return data({ done: true, error: null }, { headers });
}

export default function ResetPassword({ actionData }: Route.ComponentProps) {
  const t = useT();
  const tx = useTx();
  const busy = useNavigation().state === "submitting";
  if (actionData?.done) {
    return (
      <AuthShell title={t("reset.new_title")}>
        <p role="status" className="rounded-xl bg-brand-50 p-3 text-sm text-brand-800">{t("reset.done")}</p>
        <a href="/account" className="mt-6 block text-center font-semibold text-brand-700">{t("header.account")}</a>
      </AuthShell>
    );
  }
  return (
    <AuthShell title={t("reset.new_title")}>
      {actionData?.error === "reset.failed" && (
        <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{t("reset.failed")}</p>
      )}
      <Form method="post" className="space-y-4" noValidate>
        <FormField
          label={t("reset.new_password")}
          name="password"
          type="password"
          autoComplete="new-password"
          required
          error={actionData?.error && actionData.error !== "reset.mismatch" && actionData.error !== "reset.failed" ? tx(actionData.error) : undefined}
        />
        <FormField
          label={t("reset.confirm_password")}
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          error={actionData?.error === "reset.mismatch" ? t("reset.mismatch") : undefined}
        />
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
        >
          {t("reset.new_submit")}
        </button>
      </Form>
    </AuthShell>
  );
}
