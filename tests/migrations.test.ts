import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Supabase refuses UPDATE/DELETE without WHERE when called from the website
// ("UPDATE requires a WHERE clause"). The newest version of each function must have one.
describe("migrations", () => {
  it("every UPDATE and DELETE in the newest function versions has a WHERE", () => {
    const dir = "supabase/migrations";
    const latest = new Map<string, string>();
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
      const sql = readFileSync(`${dir}/${f}`, "utf8").replace(/--[^\n]*/g, "");
      for (const m of sql.matchAll(/create (?:or replace )?function ([\w.]+)\(.*?\n\$\$;/gs)) latest.set(m[1], `${f}: ${m[0]}`);
    }
    const bad: string[] = [];
    for (const [name, body] of latest) {
      for (const st of body.matchAll(/\b(update|delete from)\s+(public|private)\.\w+[^;]*;/gis)) {
        if (!/\bwhere\b/i.test(st[0])) bad.push(`${name}: ${st[0].replace(/\s+/g, " ").slice(0, 80)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
