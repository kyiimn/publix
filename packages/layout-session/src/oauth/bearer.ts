import type { NextFunction, Request, RequestHandler, Response } from "express";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { createLogger } from "@publix/core";
import type { AgentContext } from "../mcp/agent-context.js";
import type { OAuthStore } from "./oauth.ports.js";
import { MCP_RESOURCE_URL, PROTECTED_RESOURCE_METADATA_URL } from "./config";
import { createBearerVerifier } from "./verifier.js";

const logger = createLogger("OAuthBearer");

/** Extra claims the token service attaches to a verified token. */
type AgentTokenExtra = {
  grantUid?: unknown;
  userUid?: unknown;
  companyUid?: unknown;
  userName?: unknown;
};

/**
 * Reads the delegation claims from verified token info.
 *
 * @param auth - Verified token info produced by the token service.
 * @returns The agent context, or `null` when the claims are missing or malformed.
 */
const toAgent = (auth: AuthInfo): AgentContext | null => {
  const extra = (auth.extra ?? {}) as AgentTokenExtra;
  const { grantUid, userUid, companyUid, userName } = extra;
  if (
    typeof grantUid !== "string" ||
    typeof userUid !== "string" ||
    typeof companyUid !== "string" ||
    typeof userName !== "string"
  ) {
    return null;
  }

  return {
    agentKey: grantUid,
    clientId: auth.clientId,
    userUid,
    userName,
    companyUid,
    scopes: auth.scopes,
  };
};

/**
 * Builds bearer authentication for the MCP endpoint, bound to an OAuth store.
 *
 * Combines the SDK's RFC 6750 middleware (which renders `WWW-Authenticate` and
 * validates the token audience) with the `req.auth → req.agent` adapter, so the
 * MCP route can mount it as a single handler.
 *
 * @param store - Persistence port for the OAuth tables.
 * @returns Express request handler for bearer authentication.
 * @throws 없음 — 인증 실패는 401/403 응답으로 반환된다.
 *
 * @example
 * ```typescript
 * const oauthBearerAuth = createOAuthBearerAuth(ctsOAuthStore);
 * router.post("/", preAuthRateLimit, oauthBearerAuth, agentRateLimit, handleMcpRequest);
 * ```
 */
export const createOAuthBearerAuth = (store: OAuthStore): RequestHandler => {
  const verifier = createBearerVerifier(store);

  return (req: Request, res: Response, next: NextFunction): void => {
    const middleware = requireBearerAuth({
      verifier,
      resourceMetadataUrl: PROTECTED_RESOURCE_METADATA_URL,
      expectedResource: new URL(MCP_RESOURCE_URL),
    });

    middleware(req, res, (error?: unknown) => {
      if (error !== undefined && error !== null) {
        next(error);
        return;
      }
      if (req.auth === undefined) {
        // The SDK middleware already sent the 401/403 response.
        return;
      }

      const agent = toAgent(req.auth);
      if (agent === null) {
        logger.warn("Verified token is missing delegation claims");
        res.status(401).json({ error: "invalid_token", error_description: "Missing delegation claims" });
        return;
      }

      req.agent = agent;
      next();
    });
  };
};
