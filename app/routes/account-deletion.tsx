// Account deletion — the page Google Play links to. Anyone can read how it works;
// a signed-in person can send a deletion request. The request becomes a support
// ticket (category "account"), so staff handle it in the existing Support queue
// (see docs/ACCOUNT-DELETION.md). No database change is needed.
import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/account-deletion";
import { LegalPage } from "../components/LegalPage";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { DELETION_CONFIRM_WORD, DELETION_DAYS, deletionSections, deletionTicket, isDeletionConfirmed } from "../modules/legal/legal";
import { supportErrorText } from "../modules/support/support.server";
import { serverT } from "../modules/i18n/locale.server";
import { useT, useTx } from "../i18n/useT";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Delete your account — Marzeneb" },
    { name: "description", content: "How to delete your Marzeneb Marketplace account and what happens to your data." },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, headers } = await getHeaderUser(request);
  return data({ headerUser, signedIn: headerUser !== null }, { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } });
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const form = await request.formData();
  if (!isDeletionConfirmed(form.get("confirm"))) {
    return data({ error: "legal.err_confirm" }, { status: 400, headers });
  }
  const reason = form.get("reason");
  const ticket = deletionTicket(typeof reason === "string" ? reason : "");
  const { data: ticketId, error } = await supabase.rpc("create_support_ticket", {
    ticket_category: ticket.category,
    ticket_subject: ticket.subject,
    ticket_body: ticket.body,
    about_order: null,
  });
  if (error || typeof ticketId !== "string") {
    return data({ error: supportErrorText(error?.message ?? "", serverT(request)) }, { status: 400, headers });
  }
  throw redirect(`/help/tickets/${ticketId}?new=1`, { headers });
}

const inputClass =
  "mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100";

export default function AccountDeletion({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, signedIn } = loaderData;
  const t = useT();
  const tx = useTx();
  const busy = useNavigation().state === "submitting";

  return (
    <LegalPage headerUser={headerUser} title={t("legal.deletion_title")} sections={deletionSections()}>
      <p className="mt-4 text-slate-700">{t("legal.deletion_intro", { days: DELETION_DAYS })}</p>
      {signedIn ? (
        <Form method="post" className="mt-6 space-y-4 rounded-2xl border border-red-200 bg-red-50/60 p-5">
          <h2 className="text-lg font-bold text-ink">{t("legal.deletion_request")}</h2>
          <p className="text-sm text-slate-700">{t("legal.deletion_warning")}</p>
          {actionData?.error && <p role="alert" className="rounded-xl bg-red-100 p-3 text-sm text-red-800">{tx(actionData.error)}</p>}
          <label className="block text-sm font-medium text-ink">
            {t("legal.deletion_reason")}
            <textarea name="reason" rows={3} maxLength={1000} className={inputClass} />
          </label>
          <label className="block text-sm font-medium text-ink">
            {t("legal.deletion_confirm_label", { word: DELETION_CONFIRM_WORD })}
            <input name="confirm" required autoComplete="off" dir="ltr" className={inputClass} />
          </label>
          <button type="submit" disabled={busy}
            className="rounded-full bg-red-700 px-6 py-2.5 font-semibold text-white hover:bg-red-800 disabled:opacity-60">
            {busy ? t("help.sending") : t("legal.deletion_request")}
          </button>
        </Form>
      ) : (
        <p className="mt-6 rounded-2xl border border-brand-100 bg-white p-5 text-sm text-slate-700">
          {t("legal.deletion_sign_in")}{" "}
          <a href="/login?redirectTo=%2Faccount-deletion" className="font-semibold text-brand-700 underline">{t("header.sign_in")}</a>
        </p>
      )}
    </LegalPage>
  );
}
