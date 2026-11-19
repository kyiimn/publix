import { defineConfig } from "@playwright/test";
import { loadEnv } from "./lib/env";

loadEnv();

/**
 * Playwright config for the MCP ↔ layout reflection E2E test.
 *
 * The test connects to an already-running API + cts/layout (configured via
 * `E2E_API_URL` / `E2E_UI_URL`), drives the real token-issuance flow, opens the
 * layout in Chromium, and asserts MCP tool calls reflect on the 지면 DOM.
 *
 * `workers: 1` + `fullyParallel: false` are deliberate: the suite is a single
 * serial user journey that shares one layout session + one browser page.
 */
export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_UI_URL ?? "http://localhost:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
