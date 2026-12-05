import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      // Tests wipe this database, so it is separate from the development one.
      DATABASE_URL: process.env.TEST_DATABASE_URL || "postgresql://localhost:5433/procureai_test",
      AI_PROVIDER: "mock",
      AUTH_SECRET: "test-secret",
    },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
