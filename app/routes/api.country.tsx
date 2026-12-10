// The footer's country picker: remembers the visitor's country for a year.
import { redirect } from "react-router";
import type { Route } from "./+types/api.country";
import { ALL_COUNTRIES } from "../modules/market/market";
import { COUNTRY_COOKIE } from "../modules/market/market.server";

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const country = String(form.get("country") ?? "").toUpperCase();
  const back = String(form.get("back") ?? "/");
  const safeBack = /^\/(?!\/)[^\s]{0,500}$/.test(back) ? back : "/";
  const headers = new Headers();
  if (ALL_COUNTRIES.includes(country)) {
    headers.append("Set-Cookie", `${COUNTRY_COOKIE}=${country}; Path=/; Max-Age=31536000; SameSite=Lax`);
  }
  throw redirect(safeBack, { headers });
}

export async function loader() {
  throw redirect("/");
}
