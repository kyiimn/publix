import * as bcrypt from "bcrypt";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { oauthDb } from "./db";
import { sendOAuthError } from "./errors";

/** Client credentials decoded from an HTTP Basic header. */
type BasicCredentials = { clientId: string; clientSecret: string };

/**
 * Decodes `Authorization: Basic base64(client_id:client_secret)`.
 *
 * @param header - Raw Authorization header.
 * @returns The credentials, or `null` when the header is absent or malformed.
 */
const parseBasicCredentials = (header: string | undefined): BasicCredentials | null => {
  if (header === undefined || !header.startsWith("Basic ")) return null;
  const decoded = Buffer.from(header.slice("Basic ".length).trim(), "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator <= 0) return null;
  return {
    clientId: decoded.slice(0, separator),
    clientSecret: decoded.slice(separator + 1),
  };
};

/**
 * Normalizes confidential-client authentication for `/token` and `/revoke`.
 *
 * The MCP SDK's client middleware only reads `client_id`/`client_secret` from
 * the form body and never parses `Authorization: Basic`, and it cannot verify a
 * secret it was not given. This middleware closes both gaps:
 *
 * - Basic credentials are verified here (bcrypt) and projected into the body, so
 *   SDK handlers can proceed for machine clients and their refresh/revoke calls.
 * - A confidential client named only in the body without proof is rejected, so
 *   knowing a `client_id` is never enough.
 *
 * Public clients (no secret hash) pass through untouched.
 *
 * @param req - Express request whose form body was already parsed.
 * @param res - Express response for RFC 6749 error bodies.
 * @param next - Express continuation.
 * @returns Nothing; responds here or delegates.
 *
 * @example
 * ```typescript
 * app.use("/token", oauthPreAuthRateLimit, normalizeClientCredentials, ccTokenInterceptor);
 * ```
 */
export const normalizeClientCredentials: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  void (async (): Promise<void> => {
    try {
      const body: Record<string, unknown> =
        typeof req.body === "object" && req.body !== null
          ? (req.body as Record<string, unknown>)
          : {};
      const basic = parseBasicCredentials(req.headers.authorization);

      if (basic === null) {
        const bodyClientId = typeof body.client_id === "string" ? body.client_id : undefined;
        if (bodyClientId !== undefined) {
          const client = await oauthDb.client.findUnique({
            where: { clientId: bodyClientId },
            select: { clientSecretHash: true, isUse: true },
          });
          if (client !== null && client.isUse && client.clientSecretHash !== null) {
            res.set("WWW-Authenticate", 'Basic realm="oauth"');
            sendOAuthError(res, "invalid_client", "Client authentication required");
            return;
          }
        }
        next();
        return;
      }

      const client = await oauthDb.client.findUnique({
        where: { clientId: basic.clientId },
        select: { clientId: true, clientSecretHash: true, isUse: true },
      });
      if (client === null || !client.isUse || client.clientSecretHash === null) {
        res.set("WWW-Authenticate", 'Basic realm="oauth"');
        sendOAuthError(res, "invalid_client", "Client authentication failed");
        return;
      }

      const secretMatches = await bcrypt.compare(basic.clientSecret, client.clientSecretHash);
      if (!secretMatches) {
        res.set("WWW-Authenticate", 'Basic realm="oauth"');
        sendOAuthError(res, "invalid_client", "Client authentication failed");
        return;
      }

      if (typeof body.client_id === "string" && body.client_id !== client.clientId) {
        sendOAuthError(res, "invalid_client", "client_id does not match the authenticated client");
        return;
      }

      // Assign the merged object back: when no body parser ran (for example a
      // Basic request without a Content-Type), mutating a local `{}` would be lost.
      req.body = { ...body, client_id: client.clientId, client_secret: basic.clientSecret };
      next();
    } catch (error) {
      next(error);
    }
  })();
};
