import * as bcrypt from "bcrypt";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@publix/db";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { consumeNonce } from "./agent-nonce-cache";
import type { AgentScope, AgentTokenResponse } from "@publix/dto";

const AGENT_JWT_SECRET = new TextEncoder().encode(
  process.env.AGENT_JWT_SECRET ?? process.env.JWT_ACCESS_SECRET ?? "change-me",
);
const TOKEN_EXPIRE_SEC = Number(process.env.AGENT_TOKEN_EXPIRE ?? 900);
const CLOCK_SKEW_SEC = 300;
const MIN_NONCE_LENGTH = 8;

/** Credential material presented at `POST /agent/token`. */
export type AgentTokenHeaders = {
  keyId: string | undefined;
  secret: string | undefined;
  timestamp: string | undefined;
  nonce: string | undefined;
};

/** Claims embedded in the short-lived agent bearer token. */
export type AgentTokenClaims = {
  sub: string;
  companyUid: string;
  userUid: string;
  keyId: string;
  scope: AgentScope[];
};

/** Identity resolved from a verified agent bearer token. */
export type VerifiedAgent = {
  agentUid: string;
  keyId: string;
  userUid: string;
  userName: string;
  companyUid: string;
  scopes: string[];
};

const parseTimestamp = (raw: string | undefined): number => {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new HttpError(401, "Invalid agent timestamp", ErrorCode.INVALID_TOKEN);
  }
  const skew = Math.abs(Date.now() / 1000 - value);
  if (skew > CLOCK_SKEW_SEC) {
    throw new HttpError(401, "Agent timestamp outside allowed skew", ErrorCode.INVALID_TOKEN);
  }
  return value;
};

/**
 * Exchanges long-lived credential material for a short-lived bearer token.
 *
 * The design's HMAC scheme is not verifiable against a bcrypt-only secret, so
 * the exchange presents the secret once over TLS and the server compares it
 * with the stored hash. Timestamp skew plus single-use nonce prevent replay.
 *
 * @param headers - `X-Agent-Key-Id`, `X-Agent-Secret`, `X-Agent-Timestamp`, `X-Agent-Nonce`.
 * @returns Bearer token, TTL, and the claims it carries.
 * @throws {HttpError} 401 for missing/invalid material or replay; 403 when the
 *   credential is disabled or expired.
 *
 * @example
 * ```typescript
 * const result = await issueAgentToken({
 *   keyId: req.header("X-Agent-Key-Id"),
 *   secret: req.header("X-Agent-Secret"),
 *   timestamp: req.header("X-Agent-Timestamp"),
 *   nonce: req.header("X-Agent-Nonce"),
 * });
 * ```
 */
export const issueAgentToken = async (
  headers: AgentTokenHeaders,
): Promise<AgentTokenResponse> => {
  const { keyId, secret, timestamp, nonce } = headers;
  if (
    keyId === undefined ||
    keyId === "" ||
    secret === undefined ||
    secret === "" ||
    nonce === undefined ||
    nonce.length < MIN_NONCE_LENGTH
  ) {
    throw new HttpError(401, "Agent credentials required", ErrorCode.INVALID_TOKEN);
  }
  parseTimestamp(timestamp);

  const credential = await prisma.agentCredential.findUnique({
    where: { keyId },
    select: {
      uid: true,
      companyUid: true,
      userUid: true,
      secretHash: true,
      scopes: true,
      isUse: true,
      expiresAt: true,
    },
  });
  if (credential === null) {
    throw new HttpError(401, "Unknown agent key", ErrorCode.INVALID_TOKEN);
  }
  if (!credential.isUse) {
    throw new HttpError(403, "Agent credential is disabled", ErrorCode.AGENT_DISABLED);
  }
  if (credential.expiresAt !== null && credential.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(403, "Agent credential has expired", ErrorCode.AGENT_DISABLED);
  }
  const secretValid = await bcrypt.compare(secret, credential.secretHash);
  if (!secretValid) {
    throw new HttpError(401, "Invalid agent secret", ErrorCode.INVALID_TOKEN);
  }
  if (!consumeNonce(keyId, nonce)) {
    throw new HttpError(401, "Agent nonce already used", ErrorCode.INVALID_TOKEN);
  }

  const claims: AgentTokenClaims = {
    sub: `agent:${credential.uid}`,
    companyUid: credential.companyUid,
    userUid: credential.userUid,
    keyId,
    scope: credential.scopes as AgentScope[],
  };
  const token = await new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${String(TOKEN_EXPIRE_SEC)}s`)
    .sign(AGENT_JWT_SECRET);

  await prisma.agentCredential.update({
    where: { uid: credential.uid },
    data: { lastUsedAt: new Date() },
  });

  return { token, expiresIn: TOKEN_EXPIRE_SEC, claims };
};

/**
 * Verifies an agent bearer token and re-checks the credential in the database.
 *
 * @param token - Raw bearer token.
 * @returns Delegating user + agent identity for the request.
 * @throws {HttpError} 401 for invalid/expired tokens; 403 when the credential
 *   was disabled, expired, or its ownership changed.
 *
 * @example
 * ```typescript
 * const agent = await verifyAgentToken(rawToken);
 * ```
 */
export const verifyAgentToken = async (token: string): Promise<VerifiedAgent> => {
  const verified = await jwtVerify(token, AGENT_JWT_SECRET).catch(() => {
    throw new HttpError(401, "Invalid agent token", ErrorCode.INVALID_TOKEN);
  });
  const payload = verified.payload;
  const keyId = payload.keyId;
  const companyUid = payload.companyUid;
  const userUid = payload.userUid;
  if (
    typeof keyId !== "string" ||
    typeof companyUid !== "string" ||
    typeof userUid !== "string"
  ) {
    throw new HttpError(401, "Invalid agent token payload", ErrorCode.INVALID_TOKEN_PAYLOAD);
  }

  const credential = await prisma.agentCredential.findUnique({
    where: { keyId },
    select: {
      uid: true,
      companyUid: true,
      userUid: true,
      isUse: true,
      expiresAt: true,
      scopes: true,
    },
  });
  if (credential === null) {
    throw new HttpError(401, "Unknown agent key", ErrorCode.INVALID_TOKEN);
  }
  if (!credential.isUse) {
    throw new HttpError(403, "Agent credential is disabled", ErrorCode.AGENT_DISABLED);
  }
  if (credential.expiresAt !== null && credential.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(403, "Agent credential has expired", ErrorCode.AGENT_DISABLED);
  }
  if (credential.companyUid !== companyUid || credential.userUid !== userUid) {
    throw new HttpError(403, "Agent scope mismatch", ErrorCode.AGENT_SCOPE_MISMATCH);
  }

  const user = await prisma.userInfo.findUnique({
    where: { uid: credential.userUid },
    select: { name: true },
  });

  return {
    agentUid: credential.uid,
    keyId,
    userUid: credential.userUid,
    userName: user?.name ?? "",
    companyUid: credential.companyUid,
    scopes: credential.scopes,
  };
};
