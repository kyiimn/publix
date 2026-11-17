import * as bcrypt from "bcrypt";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { AgentScope } from "@publix/dto";
import { prisma } from "@publix/db";
import { createLogger } from "@publix/core";
import { oauthDb } from "./db";
import {
  MCP_RESOURCE_URL,
  OAUTH_ACCESS_TTL_SEC,
  OAUTH_LAST_USED_THROTTLE_MS,
  OAUTH_REFRESH_TTL_SEC,
  OAUTH_SCOPES,
} from "./config";
import { OAuthProtocolError } from "./errors";
import { generateToken, generateTokenFamilyId, hashToken } from "./token.util";

const logger = createLogger("OAuthToken");

/** Token pair returned by the token endpoint. */
export type IssuedTokens = {
  accessToken: string;
  refreshToken: string;
  tokenFamilyId: string;
  scopes: AgentScope[];
  /** Access token lifetime in seconds. */
  expiresIn: number;
};

/** Persisted OAuth client columns the token service depends on. */
type ClientRow = {
  uid: string;
  clientId: string;
  clientSecretHash: string | null;
  grantTypes: string[];
  isMachine: boolean;
  isUse: boolean;
};

/** Persisted grant columns the token service depends on. */
type GrantRow = {
  uid: string;
  clientUid: string;
  companyUid: string;
  userUid: string;
  scopes: string[];
  isUse: boolean;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
};

/**
 * Normalizes and enforces the RFC 8707 resource indicator.
 *
 * An omitted `resource` defaults to the one MCP endpoint this server protects;
 * any other value is rejected so a token can never be minted for another
 * audience.
 *
 * @param requested - Resource value supplied by the client.
 * @returns The canonical resource identifier.
 * @throws {OAuthProtocolError} `invalid_target` when the value is not this server.
 */
const normalizeResource = (requested?: string): string => {
  if (requested === undefined || requested === "") return MCP_RESOURCE_URL;
  if (requested.replace(/\/+$/, "") !== MCP_RESOURCE_URL) {
    throw new OAuthProtocolError("invalid_target", "Unsupported resource");
  }
  return MCP_RESOURCE_URL;
};

/**
 * Reports whether a string is a scope this server issues.
 *
 * @param value - Candidate scope.
 * @returns `true` when the scope is in the advertised set.
 */
const isKnownScope = (value: string): boolean => (OAUTH_SCOPES as readonly string[]).includes(value);

/**
 * Parses a space-delimited `scope` parameter.
 *
 * @param scope - Raw parameter value.
 * @returns Requested scopes, or `undefined` when nothing was requested.
 */
export const parseScopeParam = (scope?: string): string[] | undefined => {
  if (scope === undefined || scope.trim() === "") return undefined;
  return scope.split(/\s+/).filter((value) => value !== "");
};

/**
 * Narrows requested scopes to what the grant actually allows.
 *
 * @param grantScopes - Scopes recorded on the grant.
 * @param requested - Scopes requested by the client, if any.
 * @returns The scopes to bind into the token.
 * @throws {OAuthProtocolError} `invalid_scope` when a scope was never granted.
 *
 * @example
 * ```typescript
 * const scopes = resolveScopes(grant.scopes, parseScopeParam(req.body.scope));
 * ```
 */
export const resolveScopes = (grantScopes: string[], requested?: string[]): AgentScope[] => {
  const granted = grantScopes.filter(isKnownScope) as AgentScope[];
  if (requested === undefined || requested.length === 0) return granted;

  const rejected = requested.filter((scope) => !isKnownScope(scope) || !grantScopes.includes(scope));
  if (rejected.length > 0) {
    throw new OAuthProtocolError("invalid_scope", `Scope not granted: ${rejected.join(" ")}`);
  }
  return requested as AgentScope[];
};

/**
 * Loads an enabled client.
 *
 * @param clientId - Public client identifier.
 * @returns The client row.
 * @throws {OAuthProtocolError} `invalid_client` when the client is unknown or disabled.
 */
const requireClient = async (clientId: string): Promise<ClientRow> => {
  const client = await oauthDb.client.findUnique({
    where: { clientId },
    select: {
      uid: true,
      clientId: true,
      clientSecretHash: true,
      grantTypes: true,
      isMachine: true,
      isUse: true,
    },
  });
  if (client === null || !client.isUse) {
    throw new OAuthProtocolError("invalid_client", "Unknown or disabled client");
  }
  return client;
};

/**
 * Loads a grant that is currently usable.
 *
 * @param uid - Grant uid.
 * @returns The grant row.
 * @throws {OAuthProtocolError} `invalid_grant` when it is missing, disabled, or expired.
 */
const requireGrant = async (uid: string): Promise<GrantRow> => {
  const grant = await oauthDb.grant.findUnique({
    where: { uid },
    select: {
      uid: true,
      clientUid: true,
      companyUid: true,
      userUid: true,
      scopes: true,
      isUse: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
    },
  });
  if (grant === null) throw new OAuthProtocolError("invalid_grant", "Grant not found");
  if (!grant.isUse || grant.revokedAt !== null) {
    throw new OAuthProtocolError("invalid_grant", "Grant is revoked");
  }
  if (grant.expiresAt !== null && grant.expiresAt.getTime() <= Date.now()) {
    throw new OAuthProtocolError("invalid_grant", "Grant has expired");
  }
  return grant;
};

/**
 * Issues a fresh token pair.
 *
 * @param input - Grant, client, scopes, resource, and optional existing family.
 * @returns The plaintext tokens; only their hashes are persisted.
 */
const issueTokens = async (input: {
  grant: GrantRow;
  clientUid: string;
  scopes: AgentScope[];
  resource: string;
  familyId?: string;
}): Promise<IssuedTokens> => {
  const now = Date.now();
  const accessToken = generateToken();
  const refreshToken = generateToken();
  const tokenFamilyId = input.familyId ?? generateTokenFamilyId();

  await oauthDb.token.create({
    data: {
      tokenFamilyId,
      grantUid: input.grant.uid,
      clientUid: input.clientUid,
      accessTokenHash: hashToken(accessToken),
      accessExpiresAt: new Date(now + OAUTH_ACCESS_TTL_SEC * 1000),
      refreshTokenHash: hashToken(refreshToken),
      refreshExpiresAt: new Date(now + OAUTH_REFRESH_TTL_SEC * 1000),
      scopes: input.scopes,
      resource: input.resource,
    },
  });

  return {
    accessToken,
    refreshToken,
    tokenFamilyId,
    scopes: input.scopes,
    expiresIn: OAUTH_ACCESS_TTL_SEC,
  };
};

/**
 * Revokes every token in a family.
 *
 * @param familyId - Token family identifier.
 * @returns Nothing.
 */
const revokeFamily = async (familyId: string): Promise<void> => {
  await oauthDb.token.updateMany({
    where: { tokenFamilyId: familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
};

/**
 * Looks up the PKCE challenge recorded for an authorization code.
 *
 * The SDK verifies the code verifier locally, so it needs the challenge before
 * the code is consumed.
 *
 * @param code - Plaintext authorization code.
 * @returns The stored challenge, or `null` when the code is unknown.
 *
 * @example
 * ```typescript
 * const row = await findAuthorizationCode(code);
 * if (row === null) throw new InvalidGrantError("Unknown code");
 * ```
 */
export const findAuthorizationCode = async (
  code: string,
): Promise<{ codeChallenge: string } | null> =>
  oauthDb.code.findUnique({
    where: { codeHash: hashToken(code) },
    select: { codeChallenge: true },
  });

/**
 * Exchanges an authorization code for a token pair.
 *
 * @param input - Client, code, redirect URI, and optional resource.
 * @returns The issued token pair.
 * @throws {OAuthProtocolError} `invalid_grant` for unknown, expired, reused, or mismatched codes.
 *
 * @example
 * ```typescript
 * const tokens = await exchangeCode({ clientId, code, redirectUri, resource });
 * ```
 */
export const exchangeCode = async (input: {
  clientId: string;
  code: string;
  redirectUri?: string;
  resource?: string;
}): Promise<IssuedTokens> => {
  const client = await requireClient(input.clientId);
  const resource = normalizeResource(input.resource);

  if (input.redirectUri === undefined || input.redirectUri === "") {
    throw new OAuthProtocolError("invalid_grant", "redirect_uri is required");
  }

  const codeHash = hashToken(input.code);
  const row = await oauthDb.code.findUnique({ where: { codeHash } });
  if (row === null) throw new OAuthProtocolError("invalid_grant", "Unknown authorization code");
  if (row.usedAt !== null) {
    throw new OAuthProtocolError("invalid_grant", "Authorization code already used");
  }
  if (row.expiresAt.getTime() <= Date.now()) {
    throw new OAuthProtocolError("invalid_grant", "Authorization code expired");
  }
  if (row.clientUid !== client.uid) {
    throw new OAuthProtocolError("invalid_grant", "Authorization code was issued to another client");
  }
  if (row.redirectUri !== input.redirectUri) {
    throw new OAuthProtocolError("invalid_grant", "redirect_uri does not match");
  }
  if (row.resource !== resource) {
    throw new OAuthProtocolError("invalid_grant", "resource does not match");
  }

  const claimed = await oauthDb.code.updateMany({
    where: { codeHash, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (claimed.count === 0) {
    throw new OAuthProtocolError("invalid_grant", "Authorization code already used");
  }

  const grant = await requireGrant(row.grantUid);
  return issueTokens({
    grant,
    clientUid: client.uid,
    scopes: resolveScopes(grant.scopes, row.scopes),
    resource,
  });
};

/**
 * Rotates a refresh token.
 *
 * Rotation invalidates the presented token. Presenting an already-rotated token
 * is treated as theft and revokes the entire family.
 *
 * @param input - Client, refresh token, optional narrowed scopes, optional resource.
 * @returns The new token pair in the same family.
 * @throws {OAuthProtocolError} `invalid_grant` for unknown, expired, revoked, or reused tokens.
 *
 * @example
 * ```typescript
 * const tokens = await exchangeRefresh({ clientId, refreshToken });
 * ```
 */
export const exchangeRefresh = async (input: {
  clientId: string;
  refreshToken: string;
  scopes?: string[];
  resource?: string;
}): Promise<IssuedTokens> => {
  const client = await requireClient(input.clientId);
  const row = await oauthDb.token.findUnique({
    where: { refreshTokenHash: hashToken(input.refreshToken) },
  });
  if (row === null) throw new OAuthProtocolError("invalid_grant", "Unknown refresh token");

  if (row.rotatedAt !== null) {
    logger.warn("Refresh token reuse detected — revoking family", {
      tokenFamilyId: row.tokenFamilyId,
      grantUid: row.grantUid,
    });
    await revokeFamily(row.tokenFamilyId);
    throw new OAuthProtocolError("invalid_grant", "Refresh token already used");
  }
  if (row.revokedAt !== null) {
    throw new OAuthProtocolError("invalid_grant", "Refresh token revoked");
  }
  if (row.refreshExpiresAt === null || row.refreshExpiresAt.getTime() <= Date.now()) {
    throw new OAuthProtocolError("invalid_grant", "Refresh token expired");
  }
  if (row.clientUid !== client.uid) {
    throw new OAuthProtocolError("invalid_grant", "Refresh token was issued to another client");
  }

  const resource = normalizeResource(input.resource ?? row.resource);
  if (resource !== row.resource) {
    throw new OAuthProtocolError("invalid_target", "Resource does not match the token");
  }

  const grant = await requireGrant(row.grantUid);
  const scopes = resolveScopes(grant.scopes, input.scopes ?? row.scopes);

  const claimed = await oauthDb.token.updateMany({
    where: { uid: row.uid, rotatedAt: null },
    data: { rotatedAt: new Date() },
  });
  if (claimed.count === 0) {
    await revokeFamily(row.tokenFamilyId);
    throw new OAuthProtocolError("invalid_grant", "Refresh token already used");
  }

  return issueTokens({
    grant,
    clientUid: client.uid,
    scopes,
    resource,
    familyId: row.tokenFamilyId,
  });
};

/**
 * Issues a token pair for a confidential machine client.
 *
 * @param input - Client credentials and optional resource.
 * @returns The issued token pair.
 * @throws {OAuthProtocolError} `invalid_client` for wrong credentials or a non-machine client.
 *
 * @example
 * ```typescript
 * const tokens = await exchangeClientCredentials({ clientId, clientSecret });
 * ```
 */
export const exchangeClientCredentials = async (input: {
  clientId: string;
  clientSecret: string;
  resource?: string;
}): Promise<IssuedTokens> => {
  const client = await requireClient(input.clientId);
  if (!client.isMachine || client.clientSecretHash === null) {
    throw new OAuthProtocolError("invalid_client", "Client is not allowed to use client_credentials");
  }
  if (!client.grantTypes.includes("client_credentials")) {
    throw new OAuthProtocolError("invalid_client", "Client is not allowed to use client_credentials");
  }

  const secretMatches = await bcrypt.compare(input.clientSecret, client.clientSecretHash);
  if (!secretMatches) {
    throw new OAuthProtocolError("invalid_client", "Invalid client credentials");
  }

  const resource = normalizeResource(input.resource);
  const grantRef = await oauthDb.grant.findFirst({
    where: { clientUid: client.uid },
    orderBy: { createdAt: "asc" },
    select: { uid: true },
  });
  if (grantRef === null) throw new OAuthProtocolError("invalid_grant", "No grant for this client");

  const usable = await requireGrant(grantRef.uid);
  return issueTokens({
    grant: usable,
    clientUid: client.uid,
    scopes: resolveScopes(usable.scopes),
    resource,
  });
};

/**
 * Verifies a bearer token for the resource server.
 *
 * Re-reads the token, grant, client, and delegating user on every call, so
 * revocation (token, grant, client, or a user who left the company) takes effect
 * on the next request. `null` means "reject"; the bearer middleware renders 401.
 *
 * @param raw - Plaintext access token.
 * @returns SDK auth info, or `null` when the token is unusable.
 *
 * @example
 * ```typescript
 * const verifier = { verifyAccessToken };
 * ```
 */
export const verifyAccessToken = async (raw: string): Promise<AuthInfo | null> => {
  const now = Date.now();
  const row = await oauthDb.token.findUnique({
    where: { accessTokenHash: hashToken(raw) },
  });
  if (row === null || row.revokedAt !== null) return null;
  if (row.accessExpiresAt.getTime() <= now) return null;
  if (row.resource !== MCP_RESOURCE_URL) return null;

  const grant = await oauthDb.grant.findUnique({
    where: { uid: row.grantUid },
    select: {
      uid: true,
      companyUid: true,
      userUid: true,
      scopes: true,
      isUse: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
    },
  });
  if (grant === null || !grant.isUse || grant.revokedAt !== null) return null;
  if (grant.expiresAt !== null && grant.expiresAt.getTime() <= now) return null;
  if (!row.scopes.every((scope) => grant.scopes.includes(scope))) return null;

  const [client, user] = await Promise.all([
    oauthDb.client.findUnique({
      where: { uid: row.clientUid },
      select: { clientId: true, isUse: true },
    }),
    prisma.userInfo.findUnique({
      where: { uid: grant.userUid },
      select: { name: true, dept: { select: { companyUid: true } } },
    }),
  ]);
  if (client === null || !client.isUse) return null;
  if (user === null || user.dept.companyUid !== grant.companyUid) return null;

  await touchLastUsed(row.uid, row.lastUsedAt, grant.uid, grant.lastUsedAt, now);

  return {
    token: raw,
    clientId: client.clientId,
    scopes: row.scopes,
    expiresAt: Math.floor(row.accessExpiresAt.getTime() / 1000),
    resource: new URL(row.resource),
    extra: {
      grantUid: grant.uid,
      userUid: grant.userUid,
      companyUid: grant.companyUid,
      userName: user.name,
    },
  };
};

/**
 * Records usage on the token and grant rows at most once per throttle window.
 *
 * Both updates are conditional single statements, so concurrent requests cannot
 * amplify writes. Failures are logged and never fail the request.
 *
 * @param tokenUid - Token row uid.
 * @param tokenLastUsedAt - Previously recorded token usage.
 * @param grantUid - Grant row uid.
 * @param grantLastUsedAt - Previously recorded grant usage.
 * @param nowMs - Clock value for this request.
 * @returns Promise resolved after both attempts settle.
 */
const touchLastUsed = async (
  tokenUid: string,
  tokenLastUsedAt: Date | null,
  grantUid: string,
  grantLastUsedAt: Date | null,
  nowMs: number,
): Promise<void> => {
  const now = new Date(nowMs);
  const cutoff = new Date(nowMs - OAUTH_LAST_USED_THROTTLE_MS);
  const stale = [{ lastUsedAt: null }, { lastUsedAt: { lte: cutoff } }];

  if (tokenLastUsedAt === null || tokenLastUsedAt.getTime() <= cutoff.getTime()) {
    try {
      await oauthDb.token.updateMany({ where: { uid: tokenUid, OR: stale }, data: { lastUsedAt: now } });
    } catch (error) {
      logger.warn("Failed to update oauth token lastUsedAt", { tokenUid, error });
    }
  }
  if (grantLastUsedAt === null || grantLastUsedAt.getTime() <= cutoff.getTime()) {
    try {
      await oauthDb.grant.updateMany({ where: { uid: grantUid, OR: stale }, data: { lastUsedAt: now } });
    } catch (error) {
      logger.warn("Failed to update agent grant lastUsedAt", { grantUid, error });
    }
  }
};

/**
 * Revokes an access or refresh token (RFC 7009).
 *
 * Unknown or already-revoked tokens are ignored so the endpoint stays
 * idempotent.
 *
 * @param raw - Plaintext token.
 * @returns Nothing.
 *
 * @example
 * ```typescript
 * await revokeToken(req.body.token);
 * ```
 */
export const revokeToken = async (raw: string): Promise<void> => {
  const tokenHash = hashToken(raw);
  await oauthDb.token.updateMany({
    where: { OR: [{ accessTokenHash: tokenHash }, { refreshTokenHash: tokenHash }], revokedAt: null },
    data: { revokedAt: new Date() },
  });
};

/**
 * Revokes a grant and every token issued under it.
 *
 * @param uid - Grant uid.
 * @param reason - Audit-friendly revocation reason.
 * @returns `true` when a grant row was updated.
 *
 * @example
 * ```typescript
 * await revokeGrant(grantUid, "user-revoked");
 * ```
 */
export const revokeGrant = async (uid: string, reason: string): Promise<boolean> => {
  const now = new Date();
  const [grantResult] = await prisma.$transaction([
    oauthDb.grant.updateMany({
      where: { uid },
      data: { isUse: false, revokedAt: now, revokedReason: reason },
    }),
    oauthDb.token.updateMany({
      where: { grantUid: uid, revokedAt: null },
      data: { revokedAt: now },
    }),
  ]);
  return grantResult.count > 0;
};
