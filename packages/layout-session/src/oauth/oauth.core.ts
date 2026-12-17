import type { OAuthPorts } from "./oauth.ports.js";
import { assertOAuthConfig } from "./config.js";
import { createOAuthBearerAuth } from "./bearer.js";
import { createOAuthConfirmRouter, createAuthorizationServerRouter } from "./oauth.route.js";
import { dcrRateLimit, oauthPreAuthRateLimit } from "./rate-limit.js";
import { startOAuthSweep, stopOAuthSweep } from "./sweep.js";

/**
 * Bound OAuth 2.1 middleware/router bundle for an Express host.
 */
export type OAuthCore = {
  bearerAuth: ReturnType<typeof createOAuthBearerAuth>;
  confirmRouter: ReturnType<typeof createOAuthConfirmRouter>;
  createAuthorizationServerRouter: () => ReturnType<typeof createAuthorizationServerRouter>;
  oauthPreAuthRateLimit: typeof oauthPreAuthRateLimit;
  dcrRateLimit: typeof dcrRateLimit;
  startSweep: (intervalMs?: number) => void;
  stopSweep: () => void;
  assertConfig: () => void;
};

/**
 * Wires the OAuth 2.1 authorization-server pieces to the host ports.
 *
 * @param ports - Store, quota, session-probe, and audit ports.
 * @returns The bound middleware/router bundle for `app.ts`.
 * @throws 없음 — 설정 검증은 `assertConfig()` 호출 시 수행된다.
 *
 * @example
 * ```typescript
 * export const oauthCore = createOAuthCore(ports);
 * app.use(oauthCore.confirmRouter);
 * app.use(oauthCore.createAuthorizationServerRouter());
 * ```
 */
export const createOAuthCore = (ports: OAuthPorts): OAuthCore => ({
  bearerAuth: createOAuthBearerAuth(ports.store),
  confirmRouter: createOAuthConfirmRouter(ports),
  createAuthorizationServerRouter: () => createAuthorizationServerRouter(ports),
  oauthPreAuthRateLimit,
  dcrRateLimit,
  startSweep: (intervalMs?: number) => {
    startOAuthSweep(ports.store, intervalMs);
  },
  stopSweep: stopOAuthSweep,
  assertConfig: assertOAuthConfig,
});
