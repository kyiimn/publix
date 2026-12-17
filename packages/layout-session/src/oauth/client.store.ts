import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import { InvalidClientMetadataError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthClientInformationFull } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { OAuthStore } from "./oauth.ports.js";
import { OAUTH_MAX_CLIENTS, OAUTH_SCOPES } from "./config";
import { generateClientId } from "./token.util";

/**
 * Dynamic Client Registration (RFC 7591) and client lookup for the MCP SDK.
 *
 * Registration is limited to **public clients** (`token_endpoint_auth_method:
 * "none"` with PKCE). Every DCR client is a public client that never holds a
 * secret, so the SDK's client authentication cannot be bypassed by a registered
 * client.
 *
 * Registration alone grants nothing: authority exists only after a user approves
 * a grant through the consent screen.
 */

/** Grant types a DCR client may use. */
const DCR_GRANT_TYPES = ["authorization_code", "refresh_token"] as const;

/** Maximum redirect URIs per client. */
const MAX_REDIRECT_URIS = 8;

/** The persisted columns needed to build SDK client information. */
type ClientRow = {
  clientId: string;
  name: string;
  redirectUris: string[];
  grantTypes: string[];
  createdAt: Date;
};

/**
 * Reports whether a hostname belongs to the loopback interface.
 *
 * @param hostname - URL hostname (lower-cased by the URL parser).
 * @returns `true` for `localhost`, `127.0.0.1`, or `::1`.
 */
const isLoopbackHost = (hostname: string): boolean =>
  hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";

/**
 * Validates one redirect URI.
 *
 * @param value - Candidate redirect URI.
 * @returns `true` when the URI is HTTPS or HTTP on loopback, without a fragment.
 */
const isValidRedirectUri = (value: string): boolean => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash !== "") return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && isLoopbackHost(url.hostname);
};

/**
 * Maps a persisted client row to the SDK's client information shape.
 *
 * @param row - Persisted client columns.
 * @returns SDK client information (never includes a secret).
 */
const toClientInformation = (row: ClientRow): OAuthClientInformationFull => ({
  client_id: row.clientId,
  client_id_issued_at: Math.floor(row.createdAt.getTime() / 1000),
  client_name: row.name,
  redirect_uris: row.redirectUris,
  grant_types: row.grantTypes,
  token_endpoint_auth_method: "none",
  scope: OAUTH_SCOPES.join(" "),
});

/**
 * Creates the client store backed by the injected OAuth persistence port.
 *
 * Validation failures are thrown as the SDK's `InvalidClientMetadataError` so
 * the registration handler answers `400 invalid_client_metadata` (RFC 7591)
 * instead of collapsing them into a 500.
 *
 * @param store - Persistence port for the OAuth tables.
 * @returns A store implementing `getClient` and `registerClient`.
 * @throws 없음 — 검증 실패는 `InvalidClientMetadataError`로 반환된다.
 *
 * @example
 * ```typescript
 * const store = createClientStore(ctsOAuthStore);
 * const client = await store.getClient("mcp_…");
 * ```
 */
export const createClientStore = (
  store: Pick<OAuthStore, "client">,
): OAuthRegisteredClientsStore => ({
  getClient: async (clientId: string): Promise<OAuthClientInformationFull | undefined> => {
    const row = await store.client.findUnique({ where: { clientId } });
    if (row === null) return undefined;
    return toClientInformation(row);
  },

  registerClient: async (metadata): Promise<OAuthClientInformationFull> => {
    if (metadata.redirect_uris.length === 0 || metadata.redirect_uris.length > MAX_REDIRECT_URIS) {
      throw new InvalidClientMetadataError(
        `redirect_uris must contain 1-${String(MAX_REDIRECT_URIS)} entries`,
      );
    }
    if (!metadata.redirect_uris.every(isValidRedirectUri)) {
      throw new InvalidClientMetadataError(
        "redirect_uris must be https URLs (http is allowed only for loopback)",
      );
    }

    const grantTypes = metadata.grant_types ?? [...DCR_GRANT_TYPES];
    if (!grantTypes.every((grant) => (DCR_GRANT_TYPES as readonly string[]).includes(grant))) {
      throw new InvalidClientMetadataError(
        `grant_types must be a subset of ${DCR_GRANT_TYPES.join(", ")}`,
      );
    }

    const tokenAuthMethod = metadata.token_endpoint_auth_method ?? "none";
    if (tokenAuthMethod !== "none") {
      throw new InvalidClientMetadataError(
        "Dynamic registration supports public clients only (token_endpoint_auth_method must be \"none\")",
      );
    }

    const existing = await store.client.count();
    if (existing >= OAUTH_MAX_CLIENTS) {
      throw new InvalidClientMetadataError("Client registration limit reached");
    }

    const row = await store.client.create({
      data: {
        clientId: generateClientId(),
        name: (metadata.client_name ?? "MCP Client").slice(0, 100),
        redirectUris: metadata.redirect_uris,
        grantTypes,
      },
    });

    return toClientInformation(row);
  },
});
