import { defineConfig, loadEnv } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { TanStackRouterVite } from '@tanstack/router-plugin/vite';
import tailwindcss from '@tailwindcss/vite';
import obfuscatorPlugin from 'vite-plugin-javascript-obfuscator';
import type { ObfuscatorOptions } from 'javascript-obfuscator';
import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import { normalizeBasePath, toViteBase } from './src/lib/base-path';

/**
 * Production-safe javascript-obfuscator options for React 19 + Vite 8 + TanStack Router.
 *
 * Medium obfuscation. Web-breaking options are forced off; protection options
 * (`debugProtection`, `deadCodeInjection`) are intentionally ON:
 * - `renameGlobals` / `renameProperties` off — would break React props, TanStack route payloads, API JSON.
 * - `selfDefending` off — Vite/Rollup minifies AFTER this plugin (`enforce: "post"`), and selfDefending breaks on any post-transform.
 * - `debugProtection` OFF — javascript-obfuscator 5.5.0 emits `arguments` inside class field initializers when ON, which rolldown (Vite 8) rejects as a spec violation (`[PARSE_ERROR] 'arguments' is not allowed in class field initializer`). Must stay off until the obfuscator/rolldown incompatibility is resolved.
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
  debugProtection: false,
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

/** dev-playground 자원 폴백용 폰트 원본 디렉터리 — 엔진 예제 폰트(워크스페이스 단일 소스). */
const DEV_FONT_ASSET_DIR = path.resolve(__dirname, '../../../packages/layout-element/examples/fonts');

/**
 * DEV 서버 전용 미들웨어 — `<base>/dev-assets/fonts/<file>.ttf`를 엔진 예제 폰트
 * 디렉터리에서 serve한다. dev-playground의 자원 폴백
 * (`registerDevResourceFallbacks`)이 백엔드/인증 없는 환경에서 이 URL을 사용한다.
 * 이 미들웨어는 Vite 내부 base 처리보다 먼저 실행되므로, `VITE_BASE_PATH`로
 * 서브패스 배포하는 경우를 대비해 요청 URL에서 base 접두어를 직접 제거한다.
 * `apply: 'serve'`이므로 프로덕션 빌드에는 어떤 영향도 없다.
 *
 * @returns Vite plugin
 * @throws 없음
 *
 * @example
 * ```ts
 * // plugins 배열에 추가
 * plugins: [serveDevFontAssets()],
 * ```
 */
const serveDevFontAssets = (): Plugin => ({
  name: 'dev-font-assets',
  apply: 'serve',
  configureServer(server) {
    const base = server.config.base;
    server.middlewares.use((req, res, next) => {
      const rawUrl = req.url ?? '';
      const url = base !== '/' && rawUrl.startsWith(base)
        ? `/${rawUrl.slice(base.length)}`
        : rawUrl;
      if (!url.startsWith('/dev-assets/fonts/')) {
        next();
        return;
      }
      const fileName = path.basename(url.split('?')[0]);
      const filePath = path.join(DEV_FONT_ASSET_DIR, fileName);
      if (!fileName.endsWith('.ttf') || !existsSync(filePath)) {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.setHeader('Content-Type', 'font/ttf');
      createReadStream(filePath).pipe(res);
    });
  },
});

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const basePath = normalizeBasePath(env.VITE_BASE_PATH);

  return {
    base: toViteBase(basePath),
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
      serveDevFontAssets(),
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
      fs: {
        allow: [path.resolve(__dirname, '../../..')],
      },
      proxy: {
        '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
          ws: true,
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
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