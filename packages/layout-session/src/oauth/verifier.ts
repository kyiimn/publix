import * as sdkErrors from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { verifyAccessToken } from "./token.service";
import type { OAuthStore } from "./oauth.ports.js";

/**
 * SDK-facing token verifier bound to an OAuth store.
 *
 * The service layer reports rejection as `null`; the SDK's middleware expects a
 * thrown `InvalidTokenError` so it can render the RFC 6750 response. Keeping the
 * translation in one place means the resource-server middleware and the
 * provider cannot disagree about how a dead token is reported.
 *
 * @param store - Persistence port for the OAuth tables.
 * @returns An `OAuthTokenVerifier` bound to the store.
 * @throws 없음 — 토큰 실패는 `InvalidTokenError`로 반환된다.
 *
 * @example
 * ```typescript
 * requireBearerAuth({ verifier: createBearerVerifier(store), expectedResource: new URL(MCP_RESOURCE_URL) });
 * ```
 */
export const createBearerVerifier = (store: OAuthStore): OAuthTokenVerifier => ({
  verifyAccessToken: async (token) => {
    const info = await verifyAccessToken(store, token);
    if (info === null) {
      throw new sdkErrors.InvalidTokenError("Token is invalid, expired, or revoked");
    }
    return info;
  },
});
