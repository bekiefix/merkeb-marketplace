import { redirect } from "react-router";
import type { Route } from "./+types/logout";
import { getSessionUser } from "../modules/auth/session.server";

// Sign-out only happens through a POST form (prevents sign-out via a sneaky link).
export async function action({ request }: Route.ActionArgs) {
  const { supabase, headers } = await getSessionUser(request);
  await supabase.auth.signOut();
  throw redirect("/", { headers });
}

export async function loader() {
  throw redirect("/");
}
