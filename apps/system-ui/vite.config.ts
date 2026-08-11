import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { TanStackRouterVite } from '@tanstack/router-plugin/vite';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

/**
 * Base path for deployment under a sub-path.
 *
 * Resolution order:
 * 1. `VITE_BASE_PATH` environment variable (CI/CD: `VITE_BASE_PATH=/system pnpm build`)
 * 2. `.env` file (`VITE_BASE_PATH=/system`)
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