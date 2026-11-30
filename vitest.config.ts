import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Own job queues per test file, removed afterwards (src/test/setup-queues.ts).
    setupFiles: ["src/test/setup-queues.ts"],
    testTimeout: 20000,
    hookTimeout: 20000,
    globals: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
