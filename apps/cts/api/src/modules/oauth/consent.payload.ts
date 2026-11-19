import { createHmac, timingSafeEqual } from "node:crypto";
import type { AgentScope } from "@publix/cts-dto";

/**
 * Stateless consent-form payload.
 *
 * The authorization request is serialized into an HMAC-signed hidden field
 * instead of a server-side pending-request table. That keeps the flow free of
 * storage (and of abandoned-request garbage) while remaining tamper-proof.
 */

/** Values carried from `GET /authorize` to `POST /authorize/confirm`. */
export type ConsentPayload = {
  clientId: string;
  redirectUri: string;
  scopes: AgentScope[];
  state?: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  resource: string;
  userUid: string;
  /** Epoch milliseconds after which the form is rejected. */
  exp: number;
};

/**
 * Computes the HMAC of a serialized payload.
 *
 * @param body - Base64url payload body.
 * @param secret - Signing secret.
 * @returns Base64url MAC.
 */
const sign = (body: string, secret: string): string =>
  createHmac("sha256", secret).update(body).digest("base64url");

/**
 * Serializes and signs a consent payload.
 *
 * @param payload - Values to carry through the form.
 * @param secret - HMAC secret (at least 32 characters).
 * @returns `<body>.<mac>` string safe for a hidden input.
 *
 * @example
 * ```typescript
 * const sealed = sealPayload(payload, requireConsentSecret());
 * ```
 */
export const sealPayload = (payload: ConsentPayload, secret: string): string => {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body, secret)}`;
};

/**
 * Verifies and decodes a consent payload.
 *
 * Rejects tampering, malformed input, expiry, and payloads bound to another
 * user (a stolen form must not be replayable under a different session).
 *
 * @param sealed - Value produced by {@link sealPayload}.
 * @param expectedUserUid - User currently resolved by the session probe.
 * @param secret - HMAC secret.
 * @param nowMs - Clock override for deterministic tests.
 * @returns The payload, or `null` when any check fails.
 *
 * @example
 * ```typescript
 * const payload = openPayload(req.body.sealed, session.userUid, secret);
 * if (payload === null) {
 *   return;
 * }
 * ```
 */
export const openPayload = (
  sealed: string,
  expectedUserUid: string,
  secret: string,
  nowMs: number = Date.now(),
): ConsentPayload | null => {
  const separator = sealed.indexOf(".");
  if (separator <= 0) return null;

  const body = sealed.slice(0, separator);
  const providedMac = sealed.slice(separator + 1);
  const expectedMac = sign(body, secret);

  const provided = Buffer.from(providedMac);
  const expected = Buffer.from(expectedMac);
  if (provided.length !== expected.length) return null;
  if (!timingSafeEqual(provided, expected)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!isConsentPayload(parsed)) return null;
  if (parsed.exp <= nowMs) return null;
  if (parsed.userUid !== expectedUserUid) return null;

  return parsed;
};

/**
 * Structural guard for decoded payloads.
 *
 * @param value - Value parsed from the signed body.
 * @returns `true` when every required field has the expected primitive type.
 */
const isConsentPayload = (value: unknown): value is ConsentPayload => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.clientId === "string" &&
    typeof candidate.redirectUri === "string" &&
    Array.isArray(candidate.scopes) &&
    candidate.scopes.every((scope) => typeof scope === "string") &&
    (candidate.state === undefined || typeof candidate.state === "string") &&
    typeof candidate.codeChallenge === "string" &&
    candidate.codeChallengeMethod === "S256" &&
    typeof candidate.resource === "string" &&
    typeof candidate.userUid === "string" &&
    typeof candidate.exp === "number"
  );
};
