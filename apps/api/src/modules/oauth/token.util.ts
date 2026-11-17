import { createHash, randomBytes, randomUUID } from "node:crypto";

/**
 * Opaque-token primitives.
 *
 * Access tokens, refresh tokens, authorization codes, and client secrets are
 * random opaque strings. Only their SHA-256 hashes are persisted, so a database
 * read cannot yield a usable credential.
 */

/**
 * Generates a 256-bit URL-safe token.
 *
 * @returns 43-character base64url string.
 *
 * @example
 * ```typescript
 * const accessToken = generateToken();
 * ```
 */
export const generateToken = (): string => randomBytes(32).toString("base64url");

/**
 * Hashes a token for storage and lookup.
 *
 * SHA-256 is sufficient here (unlike for passwords): the input has 256 bits of
 * entropy, so offline guessing is infeasible.
 *
 * @param raw - Plaintext token.
 * @returns Lowercase hex digest.
 *
 * @example
 * ```typescript
 * const stored = hashToken(accessToken);
 * ```
 */
export const hashToken = (raw: string): string =>
  createHash("sha256").update(raw).digest("hex");

/**
 * Generates a public OAuth client identifier.
 *
 * @returns `mcp_<uuid>`.
 */
export const generateClientId = (): string => `mcp_${randomUUID()}`;

/**
 * Generates a confidential client secret.
 *
 * @returns `cs_<256-bit base64url>`.
 */
export const generateClientSecret = (): string => `cs_${randomBytes(32).toString("base64url")}`;

/**
 * Generates a delegation grant uid used as the MCP `agentKey`.
 *
 * @returns `gr_<uuid>`.
 */
export const generateGrantUid = (): string => `gr_${randomUUID()}`;

/**
 * Generates a token family identifier shared by rotated token pairs.
 *
 * @returns `tf_<256-bit base64url>`.
 */
export const generateTokenFamilyId = (): string => `tf_${randomBytes(16).toString("base64url")}`;
