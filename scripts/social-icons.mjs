// Copies the TikTok, Instagram, Facebook, Telegram, YouTube, WhatsApp, X and
// LinkedIn logo shapes from the "simple-icons" package into
// app/components/social-icon-paths.ts, so the site needs no extra download.
//
//   npm install -D simple-icons
//   node scripts/social-icons.mjs
//
// Run it again after updating simple-icons. Logos the package doesn't have are
// skipped (Marzeneb shows a coloured badge for those).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let pkgDir;
try {
  pkgDir = dirname(require.resolve("simple-icons/package.json"));
} catch {
  console.error("❌ simple-icons is not installed. Run:  npm install -D simple-icons");
  process.exit(1);
}

const WANT = {
  tiktok: ["tiktok", "TikTok"],
  instagram: ["instagram", "Instagram"],
  facebook: ["facebook", "Facebook"],
  telegram: ["telegram", "Telegram"],
  youtube: ["youtube", "YouTube"],
  whatsapp: ["whatsapp", "WhatsApp"],
  x: ["x", "X"],
  linkedin: ["linkedin", "LinkedIn"],
};

// Brand colours live in data/simple-icons.json (new versions) or _data/simple-icons.json (older ones)
let colours = [];
for (const f of ["data/simple-icons.json", "_data/simple-icons.json"]) {
  const p = join(pkgDir, f);
  if (existsSync(p)) {
    const j = JSON.parse(readFileSync(p, "utf8"));
    colours = Array.isArray(j) ? j : j.icons ?? [];
    break;
  }
}

const out = {};
for (const [network, [slug, title]] of Object.entries(WANT)) {
  const file = join(pkgDir, "icons", `${slug}.svg`);
  if (!existsSync(file)) {
    console.log(`– ${title}: not in this simple-icons version (a badge will be used)`);
    continue;
  }
  const svg = readFileSync(file, "utf8");
  const path = /<path[^>]*\sd="([^"]+)"/.exec(svg)?.[1];
  if (!path || !/^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/.test(path)) {
    console.log(`– ${title}: could not read the logo`);
    continue;
  }
  const entry = colours.find((c) => c.slug === slug || c.title === title);
  const hex = /^[0-9A-Fa-f]{6}$/.test(entry?.hex ?? "") ? entry.hex : "1F2933";
  out[network] = { title, hex, path };
  console.log(`✓ ${title}`);
}

const target = new URL("../app/components/social-icon-paths.ts", import.meta.url);
writeFileSync(
  target,
  `// Logo shapes for the social media icons, copied from simple-icons (CC0) by
//   node scripts/social-icons.mjs
// Brand names and logos belong to their owners; use them only to link to those accounts.
export const ICON_PATHS: Partial<Record<string, { title: string; hex: string; path: string }>> = ${JSON.stringify(out, null, 2)};
`,
);
console.log(`\nSaved ${Object.keys(out).length} logos to app/components/social-icon-paths.ts`);
