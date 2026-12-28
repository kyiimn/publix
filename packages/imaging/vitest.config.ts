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
      // Measure only source modules loaded by this test run, so the G1
      // filtered test command does not count untouched files as 0%.
      all: false,
      thresholds: { lines: 80, functions: 80, branches: 80 },
    },
  },
});
