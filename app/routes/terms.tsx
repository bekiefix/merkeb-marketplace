import { data } from "react-router";
import type { Route } from "./+types/terms";
import { LegalPage } from "../components/LegalPage";
import { getHeaderUser } from "../modules/auth/session.server";
import { termsSections } from "../modules/legal/legal";
import { useT } from "../i18n/useT";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Terms of service — Marzeneb" },
    { name: "description", content: "The rules for buying, selling and posting on Marzeneb Marketplace." },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, headers } = await getHeaderUser(request);
  return data({ headerUser }, { headers });
}

export default function Terms({ loaderData }: Route.ComponentProps) {
  const t = useT();
  return <LegalPage headerUser={loaderData.headerUser} title={t("footer.terms")} sections={termsSections()} />;
}
