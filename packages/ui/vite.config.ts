import { defineConfig } from 'vite';

/**
 * Library-mode Vite config for @publix/ui.
 *
 * The package ships raw TypeScript source (`main: ./src/index.ts`) — no build
 * step runs from this config. It exists because tooling (shadcn CLI) requires
 * a Vite project marker to detect the framework, and future build tooling
 * (e.g. CSS extraction, icon generation) can be wired here.
 */
export default defineConfig({});