import * as sdkErrors from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { verifyAccessToken } from "./token.service";

/**
 * SDK-facing token verifier.
 *
 * The service layer reports rejection as `null`; the SDK's middleware expects a
 * thrown `InvalidTokenError` so it can render the RFC 6750 response. Keeping the
 * translation in one place means the resource-server middleware and the
 * provider cannot disagree about how a dead token is reported.
 *
 * @example
 * ```typescript
 * requireBearerAuth({ verifier: bearerVerifier, expectedResource: new URL(MCP_RESOURCE_URL) });
 * ```
 */
export const bearerVerifier: OAuthTokenVerifier = {
  verifyAccessToken: async (token) => {
    const info = await verifyAccessToken(token);
    if (info === null) {
      throw new sdkErrors.InvalidTokenError("Token is invalid, expired, or revoked");
    }
    return info;
  },
};
