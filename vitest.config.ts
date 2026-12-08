// Settings for the automatic tests (npm test).
// Kept separate from vite.config.ts so the Cloudflare plugin isn't loaded.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/*.test.ts", "tests/*.test.tsx"], // database tests: npm run test:db
    environment: "node",
  },
});
