import { NextFunction, Request, Response } from "express";
import { ErrorCode } from "@publix/core";
import { verifyAgentCredentials } from "./agent-token.service";

const readHeader = (req: Request, name: string): string | undefined => {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/**
 * Decodes an `Authorization: Basic base64(keyId:secret)` header.
 *
 * @param authorization - The raw `Authorization` header value.
 * @returns The key id and secret, or `null` when the header is malformed.
 */
const parseBasicAuth = (authorization: string): { keyId: string; secret: string } | null => {
  const encoded = authorization.slice("Basic ".length).trim();
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon <= 0) return null;
  return { keyId: decoded.slice(0, colon), secret: decoded.slice(colon + 1) };
};

/**
 * Extracts a long-lived credential from the request, accepting either the
 * `X-Agent-Key-Id`/`X-Agent-Secret` header pair or HTTP Basic auth.
 *
 * @param req - Express request carrying one of the two credential forms.
 * @returns The key id and secret, or `null` when neither form is present.
 */
const resolveCredentials = (req: Request): { keyId: string; secret: string } | null => {
  const keyId = readHeader(req, "x-agent-key-id");
  const secret = readHeader(req, "x-agent-secret");
  if (keyId !== undefined && keyId !== "" && secret !== undefined && secret !== "") {
    return { keyId, secret };
  }

  const authorization = req.headers.authorization;
  if (authorization !== undefined && authorization.startsWith("Basic ")) {
    return parseBasicAuth(authorization);
  }
  return null;
};

/**
 * Authenticates an agent from its long-lived credential and attaches the
 * delegating identity.
 *
 * The credential is sent verbatim on every request — either as the
 * `X-Agent-Key-Id` + `X-Agent-Secret` header pair, or as HTTP Basic auth
 * (`Authorization: Basic base64(keyId:secret)`). Company isolation is
 * re-derived from the database, never trusted from the request alone.
 *
 * @param req - Express request carrying the credential headers or Basic auth.
 * @param res - Express response for the 401 envelope.
 * @param next - Express continuation.
 * @returns Promise resolved after `next()` or error forwarding.
 *
 * @example
 * ```typescript
 * router.post("/", agentAuthMiddleware, agentRateLimit, handleMcpRequest);
 * ```
 */
export const agentAuthMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const credentials = resolveCredentials(req);
    if (credentials === null) {
      res.status(401).json({
        ok: false,
        message: "Agent authentication required",
        code: ErrorCode.UNAUTHORIZED,
      });
      return;
    }

    const agent = await verifyAgentCredentials(credentials.keyId, credentials.secret);
    req.agent = {
      agentId: agent.agentUid,
      keyId: agent.keyId,
      userUid: agent.userUid,
      userName: agent.userName,
      companyUid: agent.companyUid,
      scopes: agent.scopes,
    };
    next();
  } catch (error) {
    next(error);
  }
};
