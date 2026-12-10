// Delete my account. The request is accepted at once and carried out by staff
// after 14 days (the person can cancel until then). Google Play and the App Store
// require a web page like this one, so people can delete without the app.
import { data, Form, useNavigation } from "react-router";
import type { Route } from "./+types/account.delete";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { useLocale, useT } from "../i18n/useT";
import { isMessageKey } from "../i18n/translate";
import { formatDate } from "../lib/format";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Delete your account — Marzeneb" }, { name: "robots", content: "noindex" }];
}

type DeletionState = { status: string | null; scheduled_for: string | null; blockers: string[] | null };

export async function loader({ request }: Route.LoaderArgs) {
  await requireUser(request);
  const { headerUser, supabase, headers } = await getHeaderUser(request);
  const { data: rows } = await supabase.rpc("my_account_deletion");
  const state = ((rows as DeletionState[] | null)?.[0] ?? { status: null, scheduled_for: null, blockers: [] }) as DeletionState;
  return data(
    { headerUser, state: { ...state, blockers: state.blockers ?? [] } },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  if (intent === "request") {
    if (form.get("confirm") !== "on") return data({ message: "delete.confirm" }, { status: 400, headers });
    const reason = String(form.get("reason") ?? "").slice(0, 500);
    const { error } = await supabase.rpc("request_account_deletion", { p_reason: reason });
    if (error) return data({ message: "err.generic_text" }, { status: 400, headers });
    return data({ message: "" }, { headers });
  }
  if (intent === "cancel") {
    const { error } = await supabase.rpc("cancel_account_deletion");
    if (error) return data({ message: "err.generic_text" }, { status: 400, headers });
    return data({ message: "delete.cancelled" }, { headers });
  }
  return data({ message: "" }, { status: 400, headers });
}

export default function DeleteAccount({ loaderData, actionData }: Route.ComponentProps) {
  const { state } = loaderData;
  const t = useT();
  const locale = useLocale();
  const busy = useNavigation().state === "submitting";
  const pending = state.status === "pending" && state.scheduled_for;
  const msg = actionData?.message;

  return (
    <div className="flex flex-col">
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10">
        <h1 className="text-3xl font-bold text-ink">{t("delete.title")}</h1>
        <p className="mt-3 text-slate-700">{t("delete.intro")}</p>

        {msg && isMessageKey(msg) && (
          <p role="status" className="mt-4 rounded-xl bg-brand-50 p-3 text-sm text-brand-800">{t(msg)}</p>
        )}

        {state.blockers.length > 0 && (
          <section className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="font-semibold">{t("delete.blockers")}</p>
            <ul className="mt-2 list-disc ps-5">
              {state.blockers.map((b) => {
                const key = `delete.blocker.${b}`;
                return <li key={b}>{isMessageKey(key) ? t(key) : b}</li>;
              })}
            </ul>
          </section>
        )}

        {pending ? (
          <section className="mt-6 rounded-2xl border border-red-200 bg-white p-5">
            <p className="font-semibold text-red-800">
              {t("delete.pending", { date: formatDate(state.scheduled_for!, locale) })}
            </p>
            <Form method="post" className="mt-4">
              <button
                name="intent"
                value="cancel"
                disabled={busy}
                className="rounded-full bg-brand-700 px-6 py-2.5 font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
              >
                {t("delete.cancel")}
              </button>
            </Form>
          </section>
        ) : (
          <Form method="post" className="mt-6 space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
            <label className="block text-sm font-medium text-ink">
              {t("delete.reason")}
              <textarea name="reason" maxLength={500} rows={3} className="mt-1 w-full rounded-xl border border-slate-300 p-3" />
            </label>
            <label className="flex items-start gap-3 text-sm text-slate-700">
              <input type="checkbox" name="confirm" required className="mt-1 h-5 w-5" />
              <span>{t("delete.confirm")}</span>
            </label>
            <button
              name="intent"
              value="request"
              disabled={busy}
              className="rounded-full bg-red-700 px-6 py-2.5 font-semibold text-white hover:bg-red-600 disabled:opacity-60"
            >
              {t("delete.submit")}
            </button>
          </Form>
        )}
      </main>
    </div>
  );
}
