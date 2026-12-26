import { defineConfig } from 'vitest/config';

export default defineConfig({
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
