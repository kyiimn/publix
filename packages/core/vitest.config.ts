import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@layout-engine": fileURLToPath(new URL("../layout-element/src/engine", import.meta.url)),
      "@": fileURLToPath(new URL("../layout-element/src", import.meta.url)),
    },
  },
  test: {
    globals: false,
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      thresholds: { lines: 80, functions: 80, branches: 80 },
    },
  },
});
