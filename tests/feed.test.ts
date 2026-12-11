// SOCIAL FEED: error phrases, routes, safety rules in the migration
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isMessageKey } from "../app/i18n/translate";
import { notificationTitle, NOTIFICATION_ICONS } from "../app/i18n/notification-title";
import { postErrorKey, REPORT_REASONS, UUID_RE } from "../app/modules/social/posts";

describe("feed", () => {
  it("turns every database error into a phrase people can read", () => {
    const errors = ["NOT_SIGNED_IN", "SUSPENDED", "TOO_MANY_PHOTOS", "TOO_MANY", "EMPTY_POST", "TOO_LONG", "OWN_POST", "POST_NOT_FOUND", "LISTING_NOT_FOUND", "anything else"];
    for (const e of errors) expect(isMessageKey(postErrorKey(e)), e).toBe(true);
    expect(postErrorKey("TOO_MANY_PHOTOS")).toBe("feed.err_photos"); // not mistaken for TOO_MANY
    expect(postErrorKey("TOO_MANY")).toBe("feed.err_too_many");
  });

  it("uses the same report reasons as the database and has a label for each", () => {
    const sql = readFileSync("supabase/migrations/0047_social_feed.sql", "utf8");
    for (const r of REPORT_REASONS) {
      expect(sql).toContain(`'${r}'`);
      expect(isMessageKey(`photo.reason_${r}`)).toBe(true);
    }
  });

  it("has the pages and the staff menu entry", () => {
    const routes = readFileSync("app/routes.ts", "utf8");
    for (const r of ['route("feed"', 'route("feed/:id"', 'route("api/posts"', 'route("admin/posts"']) expect(routes).toContain(r);
    expect(readFileSync("app/modules/dashboard/nav.ts", "utf8")).toContain('"/admin/posts"');
  });

  it("translates the new notifications", () => {
    for (const kind of ["post_comment", "post_removed", "post_restored"]) {
      expect(NOTIFICATION_ICONS[kind]).toBeTruthy();
      expect(notificationTitle(kind, "")?.key).toBe(`notif.${kind}`);
    }
  });

  it("keeps row-level security on every new table and lets nobody write them directly", () => {
    const sql = readFileSync("supabase/migrations/0047_social_feed.sql", "utf8");
    for (const table of ["posts", "post_likes", "post_comments", "post_reports"]) {
      expect(sql).toContain(`alter table public.${table} enable row level security;`);
    }
    expect(sql).not.toMatch(/disable row level security/i);
    expect(sql).not.toMatch(/grant (insert|update|delete)[^;]*public\.post/i);
  });

  it("checks ids before they reach the database", () => {
    expect(UUID_RE.test("2b1c7c56-1111-4a5b-9c2d-0123456789ab")).toBe(true);
    expect(UUID_RE.test("1; drop table posts")).toBe(false);
  });
});
