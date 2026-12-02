import { data, Form, redirect, useNavigation } from "react-router";
import type { Route } from "./+types/help.contact";
import { SiteHeader } from "../components/SiteHeader";
import { getHeaderUser, requireUser } from "../modules/auth/session.server";
import { TICKET_CATEGORIES } from "../modules/support/help-content";
import { getOrderChoices, readTicketForm, supportErrorText, type TicketFormErrors } from "../modules/support/support.server";
import { serverT } from "../modules/i18n/locale.server";
import { useT, useTx } from "../i18n/useT";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Contact support — Marzeneb" }, { name: "robots", content: "noindex" }];
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const { headerUser, supabase, headers, user } = await getHeaderUser(request);
  if (!user) throw redirect(`/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`, { headers });

  const orderParam = url.searchParams.get("order");
  const preselect = orderParam && UUID.test(orderParam) ? orderParam : null;
  const orders = await getOrderChoices(supabase, user.id, preselect);
  const category = url.searchParams.get("topic");

  return data(
    {
      headerUser,
      orders,
      defaults: {
        orderId: preselect && orders.some((o) => o.id === preselect) ? preselect : "",
        category: TICKET_CATEGORIES.some((c) => c.value === category) ? category! : preselect ? "order" : "",
      },
    },
    { headers: { ...Object.fromEntries(headers), "Cache-Control": "private, no-store" } },
  );
}

export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  const { values, errors } = readTicketForm(await request.formData());
  if (Object.keys(errors).length > 0) return data({ values, errors }, { status: 400, headers });

  const { data: ticketId, error } = await supabase.rpc("create_support_ticket", {
    ticket_category: values.category,
    ticket_subject: values.subject,
    ticket_body: values.body,
    about_order: values.orderId || null,
  });
  if (error || typeof ticketId !== "string") {
    return data({ values, errors: { form: supportErrorText(error?.message ?? "", serverT(request)) } as TicketFormErrors }, { status: 400, headers });
  }
  throw redirect(`/help/tickets/${ticketId}?new=1`, { headers });
}

const inputClass =
  "mt-1 w-full rounded-xl border border-brand-200 bg-white px-3 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100";

export default function ContactSupport({ loaderData, actionData }: Route.ComponentProps) {
  const { headerUser, orders, defaults } = loaderData;
  const values = actionData?.values;
  const errors = actionData?.errors ?? {};
  const busy = useNavigation().state === "submitting";
  const t = useT();
  const tx = useTx();

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader user={headerUser} />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10">
        <a href="/help" className="text-sm font-semibold text-brand-700">{t("help.back")}</a>
        <h1 className="mt-3 text-3xl font-bold text-ink">{t("help.contact")}</h1>
        <p className="mt-2 text-slate-600">
          {t("help.contact_intro")}
        </p>
        <p className="mt-4 rounded-xl bg-gold-50 p-3 text-xs text-gold-900">
          {t("help.no_secrets")}
        </p>

        {errors.form && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{tx(errors.form)}</p>}

        <Form method="post" className="mt-6 space-y-5 rounded-2xl bg-white p-6 ring-1 ring-brand-100" noValidate>
          <div>
            <label htmlFor="category" className="text-sm font-semibold text-ink">{t("help.about")}</label>
            <select id="category" name="category" required defaultValue={values?.category ?? defaults.category} className={inputClass} aria-invalid={Boolean(errors.category)}>
              <option value="" disabled>{t("help.choose_topic")}</option>
              {TICKET_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>{t(`tcat.${c.value}`)}</option>
              ))}
            </select>
            {errors.category && <p className="mt-1 text-sm text-red-700">{tx(errors.category)}</p>}
          </div>

          <div>
            <label htmlFor="orderId" className="text-sm font-semibold text-ink">{t("help.related_order")} <span className="font-normal text-slate-500">{t("common.optional")}</span></label>
            <select id="orderId" name="orderId" defaultValue={values?.orderId ?? defaults.orderId} className={inputClass}>
              <option value="">{t("help.no_order")}</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="subject" className="text-sm font-semibold text-ink">{t("help.subject")}</label>
            <input id="subject" name="subject" required minLength={5} maxLength={150} defaultValue={values?.subject} placeholder={t("help.subject_placeholder")} className={inputClass} aria-invalid={Boolean(errors.subject)} />
            {errors.subject && <p className="mt-1 text-sm text-red-700">{tx(errors.subject)}</p>}
          </div>

          <div>
            <label htmlFor="body" className="text-sm font-semibold text-ink">{t("help.describe")}</label>
            <textarea id="body" name="body" required rows={6} minLength={10} maxLength={4000} defaultValue={values?.body} placeholder={t("help.describe_placeholder")} className={inputClass} aria-invalid={Boolean(errors.body)} />
            {errors.body && <p className="mt-1 text-sm text-red-700">{tx(errors.body)}</p>}
          </div>

          <button disabled={busy} className="w-full rounded-full bg-brand-700 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
            {busy ? t("help.sending") : t("help.send")}
          </button>
        </Form>
      </main>
    </div>
  );
}
