import { Request } from "express";
import { ErrorCode, HttpError } from "@publix/core";

/** Authenticated agent identity attached to every `/mcp/layout` request. */
declare global {
  namespace Express {
    interface Request {
      /** Authenticated agent identity, set by the OAuth bearer middleware. */
      agent?: AgentContext;
      /** Request ID for audit log correlation (set by the host request-id middleware). */
      requestId?: string;
    }
  }
}

export type AgentContext = {
  /**
   * Stable agent identity: the OAuth grant uid (`gr_…`). Pairing, JSON-RPC
   * correlation, and undo ownership all key on this value.
   */
  agentKey: string;
  /** OAuth client id that the token was issued to. */
  clientId: string;
  /** Delegating human user (D-19). */
  userUid: string;
  userName: string;
  companyUid: string;
  scopes: string[];
};

/**
 * Returns the authenticated agent context or throws.
 *
 * @param req - Express request already passed through `oauthBearerAuth`.
 * @returns The agent context.
 * @throws {HttpError} 401 when the middleware did not run.
 *
 * @example
 * ```typescript
 * const agent = requireAgent(req);
 * ```
 */
export const requireAgent = (req: Request): AgentContext => {
  if (req.agent === undefined) {
    throw new HttpError(401, "Agent context missing", ErrorCode.UNAUTHORIZED);
  }
  return req.agent;
};
