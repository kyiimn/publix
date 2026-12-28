import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: 'layout-element/engine',
        replacement: fileURLToPath(
          new URL('../layout-element/src/engine/index.ts', import.meta.url),
        ),
      },
      {
        find: '@',
        replacement: fileURLToPath(new URL('../layout-element/src', import.meta.url)),
      },
    ],
  },
  test: {
    globals: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      // Barrel re-export files carry no behaviour — excluded from coverage
      // (PDF/X-4 plan G3: thresholds apply to executable source).
      exclude: ['**/index.ts'],
      thresholds: { lines: 80, functions: 80, branches: 80 },
    },
  },
});
