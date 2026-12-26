import { defineConfig } from "vitest/config";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 60000,
    hookTimeout: 30000,
    setupFiles: ["./src/test/setup.ts"],
    fileParallelism: false,
    sequence: { concurrent: false },
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      exclude: ["**/index.ts", "src/test/**"],
    },
  },
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
});
