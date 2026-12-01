// Settings for the database tests (npm run test:db).
// Each test file builds its own throw-away database in memory (a few seconds).
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/db/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
