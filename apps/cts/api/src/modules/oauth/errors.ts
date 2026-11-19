import type { Response } from "express";

/**
 * OAuth 2.1 protocol errors (RFC 6749 §5.2).
 *
 * These are wire-level errors for the `/authorize*`, `/token`, `/register`, and
 * `/revoke` surfaces. They are deliberately **not** mapped onto
 * `ErrorCode`/`HttpError`: MCP clients parse the RFC shape, and the global error
 * envelope (`{ ok: false, code }`) would break them.
 */
export type OAuthErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "invalid_scope"
  | "unsupported_grant_type"
  | "invalid_target"
  | "access_denied"
  | "server_error";

/** Status code that accompanies each protocol error. */
const STATUS_BY_CODE: Record<OAuthErrorCode, number> = {
  invalid_request: 400,
  invalid_client: 401,
  invalid_grant: 400,
  invalid_scope: 400,
  unsupported_grant_type: 400,
  invalid_target: 400,
  access_denied: 403,
  server_error: 500,
};

/**
 * A protocol-level OAuth failure raised by the OAuth service layer.
 *
 * `provider.ts` translates instances into the MCP SDK's own error classes so
 * the SDK token handler renders the RFC 6749 body instead of a 500.
 *
 * @example
 * ```typescript
 * throw new OAuthProtocolError("invalid_grant", "Authorization code expired");
 * ```
 */
export class OAuthProtocolError extends Error {
  /**
   * @param code - RFC 6749 error code.
   * @param description - Human-readable detail sent as `error_description`.
   */
  constructor(
    public readonly code: OAuthErrorCode,
    description: string,
  ) {
    super(description);
    this.name = "OAuthProtocolError";
  }

  /** @returns HTTP status this code must be sent with. */
  get status(): number {
    return STATUS_BY_CODE[this.code];
  }
}

/**
 * Writes an RFC 6749 §5.2 error response.
 *
 * @param res - Express response.
 * @param code - Protocol error code.
 * @param description - Optional human-readable detail.
 * @returns Nothing; the response is sent.
 *
 * @example
 * ```typescript
 * sendOAuthError(res, "invalid_client", "Client authentication failed");
 * ```
 */
export const sendOAuthError = (
  res: Response,
  code: OAuthErrorCode,
  description?: string,
): void => {
  res.status(STATUS_BY_CODE[code]).json({
    error: code,
    ...(description !== undefined ? { error_description: description } : {}),
  });
};
