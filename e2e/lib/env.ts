import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** True once `loadEnv` has populated `process.env` (idempotency guard). */
let loaded = false;

/**
 * Loads the repository's `.env` files into `process.env`, if present.
 *
 * Root `.env` is loaded first, then `apps/cts/api/.env` (which holds the
 * `E2E_*` values alongside the existing `AGENT_*` block), so the app-local
 * file wins on conflicts. Loading is idempotent: repeated calls are no-ops.
 *
 * Uses Node's built-in `process.loadEnvFile`, so no `dotenv` dependency is
 * required. Missing files are skipped silently.
 *
 * @returns Nothing; mutates `process.env`.
 *
 * @example
 * ```typescript
 * loadEnv();
 * const apiUrl = process.env.E2E_API_URL;
 * ```
 */
export const loadEnv = (): void => {
  if (loaded) return;
  loaded = true;

  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(here, "../..");
  for (const candidate of [resolve(root, ".env"), resolve(root, "apps/cts/api/.env")]) {
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
    }
  }
};

/** Resolved E2E configuration read from the environment. */
export type E2eConfig = {
  /** Origin of the running API server (e.g. `http://localhost:3000`). */
  apiUrl: string;
  /** Origin of the running cts/layout dev server (e.g. `http://localhost:5173`). */
  uiUrl: string;
  /** Login id of the admin/editor test account. */
  loginId: string;
  /** Password of the test account. */
  password: string;
  /** Uid of the page-layout under test. */
  layoutUid: string;
};

const ENV_NAMES: Record<keyof E2eConfig, string> = {
  apiUrl: "E2E_API_URL",
  uiUrl: "E2E_UI_URL",
  loginId: "E2E_LOGIN_ID",
  password: "E2E_PASSWORD",
  layoutUid: "E2E_LAYOUT_UID",
};

/**
 * Resolves the E2E configuration from environment variables.
 *
 * @returns The typed configuration (URLs default to localhost dev servers).
 * @throws {Error} When a required credential (`E2E_LOGIN_ID`, `E2E_PASSWORD`,
 *   `E2E_LAYOUT_UID`) is empty or missing.
 *
 * @example
 * ```typescript
 * const { apiUrl, layoutUid } = getE2eConfig();
 * ```
 */
export const getE2eConfig = (): E2eConfig => {
  loadEnv();
  const config: E2eConfig = {
    apiUrl: process.env.E2E_API_URL ?? "http://localhost:3000",
    uiUrl: process.env.E2E_UI_URL ?? "http://localhost:5173",
    loginId: process.env.E2E_LOGIN_ID ?? "",
    password: process.env.E2E_PASSWORD ?? "",
    layoutUid: process.env.E2E_LAYOUT_UID ?? "",
  };
  const missing = (["loginId", "password", "layoutUid"] as const)
    .filter((key) => config[key] === "")
    .map((key) => ENV_NAMES[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required E2E env vars: ${missing.join(", ")}`);
  }
  return config;
};
