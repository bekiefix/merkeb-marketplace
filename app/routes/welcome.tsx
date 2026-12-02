// First visit after "Continue with Google": confirm 18+ and your name.
import { data, Form, redirect, useNavigation, useSearchParams } from "react-router";
import type { Route } from "./+types/welcome";
import { getSessionUser } from "../modules/auth/session.server";
import { safeRedirectPath } from "../modules/auth/validation";
import { AuthShell } from "../components/AuthShell";
import { FormField } from "../components/FormField";
import { useT, useTx } from "../i18n/useT";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Welcome — Marzeneb" }, { name: "robots", content: "noindex" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, user, headers } = await getSessionUser(request);
  if (!user) throw redirect("/login", { headers });
  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name, adult_confirmed_at")
    .eq("id", user.id)
    .maybeSingle();
  const next = safeRedirectPath(new URL(request.url).searchParams.get("next"));
  if (profile?.adult_confirmed_at) throw redirect(next, { headers });
  return data({ name: profile?.display_name ?? "" }, { headers });
}

type WelcomeErrors = { displayName?: string; adult?: string; form?: string };

export async function action({ request }: Route.ActionArgs) {
  const { supabase, user, headers } = await getSessionUser(request);
  if (!user) throw redirect("/login", { headers });
  const form = await request.formData();
  const name = String(form.get("displayName") ?? "").trim();
  const errors: WelcomeErrors = {};
  if (name.length < 2 || name.length > 80) errors.displayName = "err.name_length";
  if (form.get("adult") !== "yes") errors.adult = "err.adult";
  if (Object.keys(errors).length) return data({ errors, name }, { status: 400, headers });

  const updated = await supabase.from("profiles").update({ display_name: name }).eq("id", user.id);
  const confirmed = await supabase.rpc("confirm_adult");
  if (updated.error || confirmed.error) {
    return data({ errors: { form: "common.try_again" } as WelcomeErrors, name }, { status: 500, headers });
  }
  throw redirect(safeRedirectPath(form.get("next")), { headers });
}

export default function Welcome({ loaderData, actionData }: Route.ComponentProps) {
  const t = useT();
  const tx = useTx();
  const [params] = useSearchParams();
  const busy = useNavigation().state === "submitting";
  const errors = actionData?.errors ?? {};

  return (
    <AuthShell title={t("welcome.title")} subtitle={t("welcome.subtitle")}>
      {errors.form && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{tx(errors.form)}</p>}
      <Form method="post" className="space-y-4" noValidate>
        <input type="hidden" name="next" value={params.get("next") ?? "/account"} />
        <FormField
          label={t("signup.name")}
          name="displayName"
          autoComplete="name"
          required
          defaultValue={actionData?.name ?? loaderData.name}
          error={tx(errors.displayName)}
        />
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
          {t("welcome.continue")}
        </button>
      </Form>
    </AuthShell>
  );
}
