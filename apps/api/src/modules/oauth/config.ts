import { AGENT_SCOPES, DEFAULT_AGENT_SCOPES, type AgentScope } from "@publix/dto";
import { readIntEnv } from "@/lib/env";

/**
 * OAuth 2.1 configuration.
 *
 * Values are resolved once at module load from the environment. Startup
 * validation in {@link assertOAuthConfig} fails fast when the issuer and
 * resource hosts diverge or when the consent HMAC secret is missing.
 */

/** Public origin of the API. Doubles as the OAuth issuer identifier. */
export const OAUTH_ISSUER = (process.env.OAUTH_ISSUER ?? "http://localhost:3000").replace(/\/+$/, "");

/**
 * Canonical resource identifier for the MCP endpoint (RFC 8707).
 *
 * Every issued token is bound to this value and the resource server rejects
 * tokens issued for anything else.
 */
export const MCP_RESOURCE_URL = ((): string => {
  const configured = process.env.MCP_RESOURCE_URL?.trim();
  if (configured !== undefined && configured !== "") return configured.replace(/\/+$/, "");
  return `${OAUTH_ISSUER}/mcp/page-layout`;
})();

/** Protected Resource Metadata URL advertised in `WWW-Authenticate` (RFC 9728). */
export const PROTECTED_RESOURCE_METADATA_URL = `${OAUTH_ISSUER}/.well-known/oauth-protected-resource/mcp/page-layout`;

/** Access token lifetime in seconds. */
export const OAUTH_ACCESS_TTL_SEC = readIntEnv("OAUTH_ACCESS_EXPIRE_SEC", 900);

/** Refresh token lifetime in seconds; matches the human session policy (14 days). */
export const OAUTH_REFRESH_TTL_SEC = readIntEnv("OAUTH_REFRESH_EXPIRE_SEC", 1_209_600);

/** Authorization code lifetime in seconds. */
export const OAUTH_CODE_TTL_SEC = 60;

/** Consent form payload lifetime. */
export const OAUTH_CONSENT_TTL_MS = 10 * 60_000;

/** Minimum interval between `lastUsedAt` writes on the verification hot path. */
export const OAUTH_LAST_USED_THROTTLE_MS = 60_000;

/** Client registrations allowed per IP per hour. */
export const OAUTH_DCR_IP_PER_HOUR = readIntEnv("OAUTH_DCR_IP_PER_HOUR", 10);

/** Maximum number of DCR-registered clients. */
export const OAUTH_MAX_CLIENTS = readIntEnv("OAUTH_MAX_CLIENTS", 200);

/** Names of the cookies used by the consent flow. */
export const CONSENT_CSRF_COOKIE = "oauth_csrf";

/** Scopes this AS advertises and accepts. */
export const OAUTH_SCOPES: readonly AgentScope[] = AGENT_SCOPES;

/** Scopes granted when the client omits `scope`. */
export const OAUTH_DEFAULT_SCOPES: AgentScope[] = DEFAULT_AGENT_SCOPES;

/**
 * Returns the consent payload signing secret.
 *
 * @returns The configured HMAC secret.
 * @throws {Error} When the secret is missing or shorter than 32 characters.
 *
 * @example
 * ```typescript
 * const sealed = sealPayload(payload, requireConsentSecret());
 * ```
 */
export const requireConsentSecret = (): string => {
  const secret = process.env.OAUTH_CONSENT_HMAC_SECRET;
  if (secret === undefined || secret.length < 32) {
    throw new Error("OAUTH_CONSENT_HMAC_SECRET must be set to at least 32 characters");
  }
  return secret;
};

/**
 * Validates required configuration and cross-field invariants that would break
 * discovery or consent at runtime.
 *
 * @returns Nothing.
 * @throws {Error} When the issuer and resource hosts differ, or when
 *         `OAUTH_CONSENT_HMAC_SECRET` is missing or shorter than 32 characters.
 *
 * @example
 * ```typescript
 * assertOAuthConfig(); // called once from app.ts
 * ```
 */
export const assertOAuthConfig = (): void => {
  requireConsentSecret();
  const issuerHost = new URL(OAUTH_ISSUER).host;
  const resourceHost = new URL(MCP_RESOURCE_URL).host;
  if (issuerHost !== resourceHost) {
    throw new Error(
      `OAUTH_ISSUER host (${issuerHost}) and MCP_RESOURCE_URL host (${resourceHost}) must match`,
    );
  }
};
