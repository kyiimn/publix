import { defineConfig } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import { builtinModules } from "module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const prodDeps = ["express", "cors", "dotenv", "jose", "ip-range-check", "zod", "@paper-gen/core"];

const nativeModules = [
  "bcrypt",
  "pg",
  "pg-native",
  "better-sqlite3",
  "@prisma/adapter-mariadb",
  "@prisma/adapter-pg",
  "prisma",
];

const isExternal = (id: string): boolean => {
  if (builtinModules.includes(id) || id.startsWith("node:")) return true;
  if (
    id.includes("@prisma/client") ||
    id.startsWith("@prisma/") ||
    id.includes("/prisma/")
  )
    return true;
  if (nativeModules.some((m) => id === m || id.startsWith(`${m}/`)))
    return true;
  if (prodDeps.includes(id)) return true;
  return false;
};

export default defineConfig({
  build: {
    outDir: "dist",
    minify: false,
    sourcemap: true,
    ssr: true,
    ssrEmitAssets: false,
    target: "node22",
    rollupOptions: {
      input: { app: path.resolve(__dirname, "src/app.ts") },
      external: (id) => isExternal(id),
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
        format: "es",
      },
    },
  },
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
});