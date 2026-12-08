// CSV download of one section of a report (read-only).
import type { Route } from "./+types/analytics.export";
import { requireUser } from "../modules/auth/session.server";
import { loadReport } from "../modules/analytics/analytics.server";
import { readRange, toCsv } from "../modules/analytics/analytics";
import { sectionRows, SECTIONS, type Section } from "../modules/analytics/report";

export async function loader({ request }: Route.LoaderArgs) {
  const { supabase, headers } = await requireUser(request);
  const url = new URL(request.url);
  const scope = url.searchParams.get("scope") === "admin" ? "admin" : "seller";
  const section = (url.searchParams.get("section") ?? "summary") as Section;
  if (!SECTIONS.includes(section)) return new Response("Unknown section", { status: 400, headers });
  const range = readRange(url);
  const report = await loadReport(supabase, scope, range.from, range.to);
  if (!report) return new Response("Not allowed", { status: 403, headers });
  const csv = "﻿" + toCsv(sectionRows(report, section)); // BOM so Excel shows Amharic correctly
  const out = new Headers(headers);
  out.set("Content-Type", "text/csv; charset=utf-8");
  out.set("Content-Disposition", `attachment; filename="marzeneb-${scope}-${section}-${range.from}-to-${range.to}.csv"`);
  out.set("Cache-Control", "private, no-store");
  return new Response(csv, { headers: out });
}
