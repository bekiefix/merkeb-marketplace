import { redirect } from "react-router";
import type { Route } from "./+types/r";
import { getSessionUser } from "../modules/auth/session.server";
import { cleanCode, refCookieHeader } from "../modules/referrals/referrals.server";

// /r/ABCD2345 — an invite link. Remember the code for 30 days, then go to sign-up.
export async function loader({ request, params }: Route.LoaderArgs) {
  const code = cleanCode(params.code);
  const { user, headers } = await getSessionUser(request);
  if (user) throw redirect("/account/referrals", { headers }); // already a member
  if (!code) throw redirect("/signup", { headers });
  headers.append("Set-Cookie", refCookieHeader(code, request));
  throw redirect("/signup", { headers });
}
