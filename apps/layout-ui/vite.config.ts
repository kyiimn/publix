import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { TanStackRouterVite } from '@tanstack/router-plugin/vite';
import tailwindcss from '@tailwindcss/vite';
import obfuscatorPlugin from 'vite-plugin-javascript-obfuscator';
import type { ObfuscatorOptions } from 'javascript-obfuscator';
import path from 'node:path';

/**
 * Production-safe javascript-obfuscator options for React 19 + Vite 8 + TanStack Router.
 *
 * Medium obfuscation. Web-breaking options are forced off; protection options
 * (`debugProtection`, `deadCodeInjection`) are intentionally ON:
 * - `renameGlobals` / `renameProperties` off — would break React props, TanStack route payloads, API JSON.
 * - `selfDefending` off — Vite/Rollup minifies AFTER this plugin (`enforce: "post"`), and selfDefending breaks on any post-transform.
 * - `debugProtection` ON — intentional. Discourages production DevTools inspection; one-time check only (`debugProtectionInterval: 0`, no recurring debugger loop). Accepted cost: production-side debugging is blocked.
 * - `deadCodeInjection` ON — intentional. Accepted cost: bundle-size overhead in exchange for stronger reverse-engineering resistance; `controlFlowFlattening` stays off to keep the runtime penalty bounded.
 * - `controlFlowFlattening` off — 30~80% performance hit + breaks function references (this._property, callbacks).
 * - `stringArrayCallsTransform` off — lengthens lookup chain, risk of undefined propagation.
 * - `stringArrayWrappersType: 'variable'` — faster than 'function', same obfuscation level for our use case.
 * - `stringArrayEncoding: ['base64']` — rc4 is 30-50% slower; base64 is the web sweet spot.
 * - `target: 'browser'` — default; use `'browser-no-eval'` only if CSP forbids eval.
 *
 * @see https://github.com/javascript-obfuscator/javascript-obfuscator#options
 */
const productionObfuscatorOptions: ObfuscatorOptions = {
  compact: true,
  controlFlowFlattening: false,
  controlFlowFlatteningThreshold: 0,
  deadCodeInjection: true,
  debugProtection: true,
  debugProtectionInterval: 0,
  disableConsoleOutput: false,
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  renameProperties: false,
  selfDefending: false,
  simplify: true,
  stringArray: true,
  stringArrayCallsTransform: false,
  stringArrayCallsTransformThreshold: 0,
  stringArrayEncoding: ['base64'],
  stringArrayIndexShift: true,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayWrappersCount: 2,
  stringArrayWrappersChainedCalls: true,
  stringArrayWrappersParametersMaxCount: 4,
  stringArrayWrappersType: 'variable',
  stringArrayThreshold: 0.5,
  transformObjectKeys: false,
  numbersToExpressions: true,
  splitStrings: true,
  splitStringsChunkLength: 10,
  unicodeEscapeSequence: false,
  target: 'browser',
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const basePath = env.VITE_BASE_PATH || '/';

  return {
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
        // layout-element는 자체 빌드에서 이미 난독화됨. workspace symlink가
        // 실제 경로로 resolve되어 node_modules 패턴을 빠져나가므로 명시적 제외.
        exclude: [/node_modules/, /packages\/layout-element\//],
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
  };
});