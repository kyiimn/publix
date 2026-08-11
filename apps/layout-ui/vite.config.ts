import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { TanStackRouterVite } from '@tanstack/router-plugin/vite';
import tailwindcss from '@tailwindcss/vite';
import obfuscatorPlugin from 'vite-plugin-javascript-obfuscator';
import type { ObfuscatorOptions } from 'javascript-obfuscator';
import path from 'node:path';

/**
 * Production-safe javascript-obfuscator options for React 19 + Vite 8 + TanStack Router.
 *
 * Medium obfuscation with web-breaking options forced off:
 * - `renameGlobals` / `renameProperties` off — would break React props, TanStack route payloads, API JSON.
 * - `selfDefending` off — Vite/Rollup minifies AFTER this plugin (`enforce: "post"`), and selfDefending breaks on any post-transform.
 * - `debugProtection` off — freezes DevTools; bad UX for legitimate users.
 * - `deadCodeInjection` off — up to +200% bundle size.
 * - `stringArrayEncoding: ['base64']` — rc4 is 30-50% slower; base64 is the web sweet spot.
 * - `target: 'browser'` — default; use `'browser-no-eval'` only if CSP forbids eval.
 *
 * @see https://github.com/javascript-obfuscator/javascript-obfuscator#options
 */
const productionObfuscatorOptions: ObfuscatorOptions = {
  compact: true,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.75,
  deadCodeInjection: false,
  debugProtection: false,
  debugProtectionInterval: 0,
  disableConsoleOutput: false,
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  renameProperties: false,
  selfDefending: false,
  simplify: true,
  stringArray: true,
  stringArrayCallsTransform: true,
  stringArrayCallsTransformThreshold: 0.5,
  stringArrayEncoding: ['base64'],
  stringArrayIndexShift: true,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayWrappersCount: 2,
  stringArrayWrappersChainedCalls: true,
  stringArrayWrappersParametersMaxCount: 4,
  stringArrayWrappersType: 'function',
  stringArrayThreshold: 0.5,
  transformObjectKeys: false,
  numbersToExpressions: true,
  splitStrings: true,
  splitStringsChunkLength: 10,
  unicodeEscapeSequence: false,
  target: 'browser',
};

/**
 * Base path for deployment under a sub-path.
 *
 * Resolution order:
 * 1. `VITE_BASE_PATH` environment variable (CI/CD: `VITE_BASE_PATH=/paper-gen pnpm build`)
 * 2. `.env` file (`VITE_BASE_PATH=/paper-gen`)
 * 3. Fallback: `/` (root deployment)
 *
 * The value is injected into `import.meta.env.VITE_BASE_PATH` via `define`
 * so that `main.tsx` can read it at runtime without a separate `.env` entry.
 */
const basePath = process.env.VITE_BASE_PATH || '/';

export default defineConfig({
  base: basePath,
  define: {
    'import.meta.env.VITE_BASE_PATH': JSON.stringify(basePath),
  },
  plugins: [
    TanStackRouterVite({
      routesDirectory: './src/routes',
      generatedRouteTree: './src/routeTree.gen.ts',
    }),
    react(),
    tailwindcss(),
    obfuscatorPlugin({
      apply: 'build',
      exclude: [/node_modules/],
      options: productionObfuscatorOptions,
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  test: {
    environment: 'jsdom',
    coverage: {
      provider: 'v8',
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
      },
    },
  },
});