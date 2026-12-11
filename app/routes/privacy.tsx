import { data } from "react-router";
import type { Route } from "./+types/privacy";
import { LegalPage } from "../components/LegalPage";
import { getHeaderUser } from "../modules/auth/session.server";
import { privacySections } from "../modules/legal/legal";
import { useT } from "../i18n/useT";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Privacy policy — Marzeneb" },
    { name: "description", content: "What personal information Marzeneb Marketplace collects, why, who it is shared with, and your choices." },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { headerUser, headers } = await getHeaderUser(request);
  return data({ headerUser }, { headers });
}

export default function Privacy({ loaderData }: Route.ComponentProps) {
  const t = useT();
  return <LegalPage headerUser={loaderData.headerUser} title={t("footer.privacy")} sections={privacySections()} />;
}
