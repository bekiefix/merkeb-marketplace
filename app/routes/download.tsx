import { redirect } from "react-router";
import type { Route } from "./+types/download";
import { requireUser } from "../modules/auth/session.server";
import { createDownloadLink } from "../modules/catalog/files.server";

// POST /download/:fileId → checks the purchase → sends a 5-minute download link.
// (POST only, so links can't be triggered by simply visiting or sharing a URL.)
export async function action({ request, params }: Route.ActionArgs) {
  const { supabase, headers } = await requireUser(request);
  if (!/^[0-9a-f-]{36}$/i.test(params.fileId)) throw new Response("Not found", { status: 404, headers });
  const url = await createDownloadLink(supabase, params.fileId);
  if (!url) throw new Response("You don't have access to this file.", { status: 403, headers });
  throw redirect(url, { headers });
}

export async function loader() {
  throw redirect("/orders");
}
