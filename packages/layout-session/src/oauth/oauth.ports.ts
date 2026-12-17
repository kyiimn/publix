import type { Request } from "express";

/**
 * Domain-neutral storage, quota, session-probe, and audit ports for the OAuth
 * 2.1 authorization-server core.
 *
 * CTS and DTP each supply their own adapters (Prisma schema, user model, quota
 * policy, session cookie verification, audit log). The OAuth core never imports
 * a product DB, DTO, or logger.
 *
 * @module @publix/layout-session
 */

/** Persisted OAuth client columns the protocol needs. */
export type OAuthClientRecord = {
  uid: string;
  clientId: string;
  name: string;
  redirectUris: string[];
  grantTypes: string[];
  createdAt: Date;
};

/** Persisted delegation grant columns the protocol needs. */
export type OAuthGrantRecord = {
  uid: string;
  clientUid: string;
  companyUid: string;
  userUid: string;
  scopes: string[];
  isUse: boolean;
  expiresAt: Date | null;
  revokedAt: Date | null;
  revokedReason: string | null;
  lastUsedAt: Date | null;
  consentedAt: Date;
  createdAt: Date;
};

/** Persisted authorization code columns the protocol needs. */
export type OAuthCodeRecord = {
  codeHash: string;
  clientUid: string;
  grantUid: string;
  redirectUri: string;
  scopes: string[];
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  expiresAt: Date;
  usedAt: Date | null;
};

/** Persisted token-pair columns the protocol needs. */
export type OAuthTokenRecord = {
  uid: string;
  tokenFamilyId: string;
  grantUid: string;
  clientUid: string;
  accessTokenHash: string;
  accessExpiresAt: Date;
  refreshTokenHash: string | null;
  refreshExpiresAt: Date | null;
  scopes: string[];
  resource: string;
  lastUsedAt: Date | null;
  rotatedAt: Date | null;
  revokedAt: Date | null;
};

/** Creation input for a dynamic client registration row. */
export type OAuthClientCreateData = {
  clientId: string;
  name: string;
  redirectUris: string[];
  grantTypes: string[];
};

/** Creation input for an authorization code row. */
export type OAuthCodeCreateData = {
  codeHash: string;
  clientUid: string;
  grantUid: string;
  redirectUri: string;
  scopes: string[];
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  expiresAt: Date;
};

/** Creation input for a token pair row. */
export type OAuthTokenCreateData = {
  tokenFamilyId: string;
  grantUid: string;
  clientUid: string;
  accessTokenHash: string;
  accessExpiresAt: Date;
  refreshTokenHash: string;
  refreshExpiresAt: Date;
  scopes: string[];
  resource: string;
};

/** Upsert input for consent approval (reviving a grant clears revocation/expiry). */
export type OAuthGrantUpsertArgs = {
  where: { clientUid_userUid: { clientUid: string; userUid: string } };
  create: {
    uid: string;
    clientUid: string;
    companyUid: string;
    userUid: string;
    scopes: string[];
    consentedAt: Date;
    isUse: true;
  };
  update: {
    companyUid: string;
    scopes: string[];
    consentedAt: Date;
    isUse: true;
    revokedAt: null;
    revokedReason: null;
    expiresAt: null;
  };
  select?: unknown;
};

/** Mutable grant fields. */
export type OAuthGrantUpdateData = {
  isUse?: boolean;
  lastUsedAt?: Date;
  revokedAt?: Date | null;
  revokedReason?: string | null;
  scopes?: string[];
  expiresAt?: Date | null;
};

/** Grant filter shapes issued by the protocol services. */
export type OAuthGrantWhere = {
  uid?: string;
  companyUid?: string;
  userUid?: string;
  clientUid_userUid?: { clientUid: string; userUid: string };
  isUse?: boolean;
  revokedAt?: Date | null;
  expiresAt?: { gt: Date } | null;
  OR?: Array<
    | { expiresAt: null }
    | { expiresAt: { gt: Date } }
    | { lastUsedAt: null }
    | { lastUsedAt: { lte: Date } }
  >;
};

/** Token filter shapes issued by the protocol services. */
export type OAuthTokenWhere = {
  uid?: string;
  tokenFamilyId?: string;
  grantUid?: string;
  rotatedAt?: Date | null;
  revokedAt?: Date | null;
  OR?: Array<
    | { lastUsedAt: null }
    | { lastUsedAt: { lte: Date } }
    | { accessTokenHash: string }
    | { refreshTokenHash: string }
  >;
};

/** Token fields updated by rotation, revocation, and last-used throttling. */
export type OAuthTokenUpdateData = {
  revokedAt?: Date;
  rotatedAt?: Date;
  lastUsedAt?: Date;
};

/** Grant delegate surface shared by the store and the quota transaction. */
export type OAuthGrantDelegate = {
  findUnique: (args: { where: OAuthGrantWhere }) => Promise<OAuthGrantRecord | null>;
  findFirst: (args: { where: OAuthGrantWhere }) => Promise<OAuthGrantRecord | null>;
  findMany: (args: {
    where: OAuthGrantWhere;
    orderBy?: { createdAt: "desc" };
  }) => Promise<OAuthGrantRecord[]>;
  upsert: (args: OAuthGrantUpsertArgs) => Promise<{ uid: string }>;
  update: (args: { where: { uid: string }; data: OAuthGrantUpdateData }) => Promise<OAuthGrantRecord>;
  updateMany: (args: {
    where: OAuthGrantWhere;
    data: OAuthGrantUpdateData;
  }) => Promise<{ count: number }>;
  count: (args: { where: OAuthGrantWhere }) => Promise<number>;
};

/** Persistence port for OAuth tables. */
export type OAuthStore = {
  client: {
    findUnique: (args: {
      where: { clientId?: string; uid?: string };
    }) => Promise<OAuthClientRecord | null>;
    findMany: (args: {
      where?: { uid?: { in: string[] } };
      select?: unknown;
    }) => Promise<OAuthClientRecord[]>;
    count: () => Promise<number>;
    create: (args: { data: OAuthClientCreateData; select?: unknown }) => Promise<OAuthClientRecord>;
  };
  grant: OAuthGrantDelegate;
  code: {
    create: (args: { data: OAuthCodeCreateData }) => Promise<OAuthCodeRecord>;
    findUnique: (args: { where: { codeHash: string } }) => Promise<OAuthCodeRecord | null>;
    updateMany: (args: {
      where: { codeHash: string; usedAt: null };
      data: { usedAt: Date };
    }) => Promise<{ count: number }>;
    deleteMany: (args: { where: { expiresAt: { lt: Date } } }) => Promise<{ count: number }>;
  };
  token: {
    create: (args: { data: OAuthTokenCreateData }) => Promise<OAuthTokenRecord>;
    findUnique: (args: {
      where: { accessTokenHash?: string; refreshTokenHash?: string };
    }) => Promise<OAuthTokenRecord | null>;
    updateMany: (args: {
      where: OAuthTokenWhere;
      data: OAuthTokenUpdateData;
    }) => Promise<{ count: number }>;
    deleteMany: (args: { where: { accessExpiresAt: { lt: Date } } }) => Promise<{ count: number }>;
  };
  user: {
    findUnique: (args: { where: { uid: string } }) => Promise<{ name: string; companyUid: string } | null>;
    findMany: (args: {
      where: { uid: { in: string[] } };
      select?: unknown;
    }) => Promise<{ uid: string; name: string }[]>;
  };
  /**
   * Revokes a grant and every live token issued under it atomically.
   *
   * @param uid - Grant uid.
   * @param reason - Audit-friendly revocation reason.
   * @param at - Revocation timestamp.
   * @returns `true` when a grant row was updated.
   */
  revokeGrantAndTokens: (uid: string, reason: string, at: Date) => Promise<boolean>;
};

/** Transaction client surface used inside the company quota lock. */
export type OAuthQuotaTx = {
  grant: Pick<OAuthGrantDelegate, "findUnique" | "upsert" | "update" | "count">;
};

/** Host quota policy: company MCP connection limit + serialized quota section. */
export type OAuthQuotaPort = {
  /**
   * Reads the company's MCP connection limit (`mcpLimit`; `-1` disabled, `0` unlimited).
   *
   * @param companyUid - Company identifier.
   * @returns The company MCP limit.
   */
  getMcpLimit: (companyUid: string) => Promise<number>;

  /**
   * Runs a callback inside a per-company quota transaction lock.
   *
   * @param companyUid - Company identifier.
   * @param fn - Callback receiving the transaction-scoped grant delegate.
   * @returns The callback result.
   */
  withQuotaLock: <T>(companyUid: string, fn: (tx: OAuthQuotaTx) => Promise<T>) => Promise<T>;
};

/** Identity resolved from the host's browser session. */
export type ProbedSession = {
  userUid: string;
  userName: string;
  companyUid: string;
};

/**
 * Read-only human session probe (existing login cookie).
 * Implementations must never create, rotate, or clear the session.
 */
export type SessionProbe = (req: Request) => Promise<ProbedSession | null>;

/** Request metadata copied into the consent audit record. */
export type OAuthAuditRequestContext = {
  method: string;
  route: string;
  requestId?: string;
  ipAddress?: string;
};

/** Consent audit sink supplied by the host. */
export type OAuthAuditPort = {
  recordConsent: (input: {
    session: ProbedSession;
    grantUid: string;
    clientId: string;
    scopes: string[];
    request: OAuthAuditRequestContext;
  }) => Promise<void>;
};

/** Complete port bundle for the OAuth 2.1 core. */
export type OAuthPorts = {
  store: OAuthStore;
  quota: OAuthQuotaPort;
  sessionProbe: SessionProbe;
  audit?: OAuthAuditPort;
};
