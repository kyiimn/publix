import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtinModules } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const isExternal = (id: string): boolean => {
  if (builtinModules.includes(id) || id.startsWith('node:')) return true;
  if (id.includes('@prisma/client') || id.startsWith('@prisma/') || id.includes('/prisma/')) return true;
  if (['pg', 'pg-native', 'prisma', '@prisma/adapter-pg'].some((m) => id === m || id.startsWith(`${m}/`))) {
    return true;
  }
  return false;
};

export default defineConfig({
  build: {
    outDir: 'dist',
    minify: false,
    sourcemap: true,
    ssr: true,
    ssrEmitAssets: false,
    target: 'node22',
    rollupOptions: {
      input: { app: path.resolve(__dirname, 'src/app.ts') },
      external: (id) => isExternal(id),
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
        format: 'es',
      },
    },
  },
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
});
