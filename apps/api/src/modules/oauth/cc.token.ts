import type { NextFunction, Request, RequestHandler, Response } from "express";
import { createLogger } from "@publix/core";
import { OAuthProtocolError, sendOAuthError } from "./errors";
import { exchangeClientCredentials } from "./token.service";

const logger = createLogger("OAuthClientCredentials");

/**
 * Reads one form field as a non-empty string.
 *
 * @param req - Token request (body parsed by the global urlencoded parser).
 * @param name - Field name.
 * @returns The value, or `undefined` when absent or not a string.
 */
const readField = (req: Request, name: string): string | undefined => {
  const body = req.body as Record<string, unknown> | undefined;
  const value = body?.[name];
  return typeof value === "string" && value !== "" ? value : undefined;
};

/**
 * Serves the `client_credentials` grant on `POST /token`.
 *
 * The MCP SDK's token handler rejects `client_credentials` outright ("additional
 * auth methods will not be added on the server side"), so this interceptor runs
 * ahead of it and passes every other grant type through untouched. Machine
 * clients therefore stay fully standard on the wire while sharing the same token
 * table, refresh rotation, and revocation path as interactive clients.
 *
 * Credentials arrive in the body because `normalizeClientCredentials` runs first
 * and projects verified Basic auth into it.
 *
 * @param req - Express request.
 * @param res - Express response.
 * @param next - Continues to the SDK token handler for other grant types.
 * @returns Nothing; responds here or delegates.
 *
 * @example
 * ```typescript
 * app.use("/token", preAuthRateLimit, ccTokenInterceptor);
 * ```
 */
export const ccTokenInterceptor: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  if (readField(req, "grant_type") !== "client_credentials") {
    next();
    return;
  }

  void (async (): Promise<void> => {
    try {
      const clientId = readField(req, "client_id");
      const clientSecret = readField(req, "client_secret");

      if (clientId === undefined || clientSecret === undefined) {
        res.set("WWW-Authenticate", 'Basic realm="oauth"');
        sendOAuthError(res, "invalid_client", "Client authentication required");
        return;
      }

      const resource = readField(req, "resource");
      const issued = await exchangeClientCredentials({
        clientId,
        clientSecret,
        ...(resource !== undefined ? { resource } : {}),
      });

      res.status(200).json({
        access_token: issued.accessToken,
        token_type: "Bearer",
        expires_in: issued.expiresIn,
        refresh_token: issued.refreshToken,
        scope: issued.scopes.join(" "),
      });
    } catch (error) {
      if (error instanceof OAuthProtocolError) {
        if (error.code === "invalid_client") {
          res.set("WWW-Authenticate", 'Basic realm="oauth"');
        }
        sendOAuthError(res, error.code, error.message);
        return;
      }
      logger.error("client_credentials exchange failed", { error });
      sendOAuthError(res, "server_error", "Internal error");
    }
  })();
};
