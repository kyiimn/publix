import { randomUUID } from "node:crypto";
import type { OAuthGrantWhere, OAuthStore } from "./oauth.ports.js";

/**
 * Minimal in-memory stand-in for the OAuth tables, used by integration tests
 * that exercise the real SDK handlers and token service over HTTP.
 *
 * It implements the {@link OAuthStore} port operations the OAuth core issues —
 * no more — so a new query shape surfaces as a test failure instead of being
 * silently "matched" by a permissive fake.
 */

type ClientRow = {
  uid: string;
  clientId: string;
  name: string;
  redirectUris: string[];
  grantTypes: string[];
  createdAt: Date;
  updatedAt: Date;
};

type GrantRow = {
  uid: string;
  clientUid: string;
  companyUid: string;
  userUid: string;
  scopes: string[];
  isUse: boolean;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  consentedAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type CodeRow = {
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
  createdAt: Date;
};

type TokenRow = {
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
  createdAt: Date;
};

/** A stored user used by the resource-server verification path. */
export type MemoryUser = { uid: string; name: string; companyUid: string };

const matchesGrantWhere = (row: GrantRow, where: OAuthGrantWhere): boolean => {
  if (where.uid !== undefined && row.uid !== where.uid) return false;
  if (where.companyUid !== undefined && row.companyUid !== where.companyUid) return false;
  if (where.userUid !== undefined && row.userUid !== where.userUid) return false;
  if (
    where.clientUid_userUid !== undefined &&
    (row.clientUid !== where.clientUid_userUid.clientUid ||
      row.userUid !== where.clientUid_userUid.userUid)
  ) {
    return false;
  }
  if (where.isUse !== undefined && row.isUse !== where.isUse) return false;
  if (where.revokedAt === null && row.revokedAt !== null) return false;
  if (where.OR !== undefined) {
    const matched = where.OR.some((clause) => {
      if ("expiresAt" in clause) {
        if (clause.expiresAt === null) return row.expiresAt === null;
        return row.expiresAt !== null && row.expiresAt > clause.expiresAt.gt;
      }
      if (clause.lastUsedAt === null) return row.lastUsedAt === null;
      return row.lastUsedAt !== null && row.lastUsedAt <= clause.lastUsedAt.lte;
    });
    if (!matched) return false;
  }
  return true;
};

/**
 * Creates an isolated OAuth store plus the raw arrays tests inspect.
 *
 * @param user - Delegating user returned by `store.user.findUnique`.
 * @returns `{ store, seed }` where `seed` exposes raw arrays for assertions.
 *
 * @example
 * ```typescript
 * const { store, seed } = createMemoryOAuthStore({ uid: "user-1", name: "홍길동", companyUid: "company-1" });
 * ```
 */
export const createMemoryOAuthStore = (user: MemoryUser) => {
  const clients: ClientRow[] = [];
  const grants: GrantRow[] = [];
  const codes: CodeRow[] = [];
  const tokens: TokenRow[] = [];

  const now = (): Date => new Date();

  const store: OAuthStore = {
    client: {
      findUnique: async (args) => {
        const { clientId, uid } = args.where;
        return (
          clients.find(
            (row) => (clientId !== undefined && row.clientId === clientId) || (uid !== undefined && row.uid === uid),
          ) ?? null
        );
      },
      count: async () => clients.length,
      create: async (args) => {
        const row: ClientRow = {
          uid: randomUUID(),
          clientId: args.data.clientId,
          name: args.data.name,
          redirectUris: args.data.redirectUris,
          grantTypes: args.data.grantTypes,
          createdAt: now(),
          updatedAt: now(),
        };
        clients.push(row);
        return row;
      },
      findMany: async (args) => {
        const inList = args.where?.uid?.in;
        return clients.filter((row) => inList === undefined || inList.includes(row.uid));
      },
    },

    grant: {
      findUnique: async (args) =>
        grants.find((row) => matchesGrantWhere(row, args.where)) ?? null,
      findFirst: async (args) => grants.find((row) => matchesGrantWhere(row, args.where)) ?? null,
      findMany: async (args) => grants.filter((row) => matchesGrantWhere(row, args.where)),
      upsert: async (args) => {
        const existing = grants.find((row) => matchesGrantWhere(row, args.where));
        if (existing !== undefined) {
          Object.assign(existing, args.update, { updatedAt: now() });
          return { uid: existing.uid };
        }
        const row: GrantRow = {
          uid: args.create.uid,
          clientUid: args.create.clientUid,
          companyUid: args.create.companyUid,
          userUid: args.create.userUid,
          scopes: args.create.scopes,
          isUse: args.create.isUse,
          expiresAt: null,
          lastUsedAt: null,
          consentedAt: args.create.consentedAt,
          revokedAt: null,
          revokedReason: null,
          createdAt: now(),
          updatedAt: now(),
        };
        grants.push(row);
        return { uid: row.uid };
      },
      update: async (args) => {
        const row = grants.find((candidate) => candidate.uid === args.where.uid);
        if (row === undefined) throw new Error("grant not found");
        Object.assign(row, args.data, { updatedAt: now() });
        return row;
      },
      updateMany: async (args) => {
        let count = 0;
        for (const row of grants) {
          if (!matchesGrantWhere(row, args.where)) continue;
          Object.assign(row, args.data);
          count += 1;
        }
        return { count };
      },
      count: async (args) => grants.filter((row) => matchesGrantWhere(row, args.where)).length,
    },

    code: {
      create: async (args) => {
        const row: CodeRow = { usedAt: null, createdAt: now(), ...args.data };
        codes.push(row);
        return row;
      },
      findUnique: async (args) =>
        codes.find((row) => row.codeHash === args.where.codeHash) ?? null,
      updateMany: async (args) => {
        const row = codes.find(
          (candidate) => candidate.codeHash === args.where.codeHash && candidate.usedAt === null,
        );
        if (row === undefined) return { count: 0 };
        row.usedAt = args.data.usedAt;
        return { count: 1 };
      },
      deleteMany: async (args) => {
        const kept = codes.filter((row) => !(row.expiresAt < args.where.expiresAt.lt));
        const count = codes.length - kept.length;
        codes.length = 0;
        codes.push(...kept);
        return { count };
      },
    },

    token: {
      create: async (args) => {
        const row: TokenRow = {
          ...args.data,
          uid: randomUUID(),
          lastUsedAt: null,
          rotatedAt: null,
          revokedAt: null,
          createdAt: now(),
        };
        tokens.push(row);
        return row;
      },
      findUnique: async (args) => {
        const { accessTokenHash, refreshTokenHash } = args.where;
        return (
          tokens.find(
            (row) =>
              (accessTokenHash !== undefined && row.accessTokenHash === accessTokenHash) ||
              (refreshTokenHash !== undefined && row.refreshTokenHash === refreshTokenHash),
          ) ?? null
        );
      },
      updateMany: async (args) => {
        const where = args.where;
        let count = 0;
        for (const row of tokens) {
          if (typeof where.uid === "string" && row.uid !== where.uid) continue;
          if (typeof where.tokenFamilyId === "string" && row.tokenFamilyId !== where.tokenFamilyId) continue;
          if (typeof where.grantUid === "string" && row.grantUid !== where.grantUid) continue;
          if (where.rotatedAt === null && row.rotatedAt !== null) continue;
          if (where.revokedAt === null && row.revokedAt !== null) continue;
          if (where.OR !== undefined) {
            const matched = where.OR.some((clause) => {
              if ("accessTokenHash" in clause) return row.accessTokenHash === clause.accessTokenHash;
              if ("refreshTokenHash" in clause) return row.refreshTokenHash === clause.refreshTokenHash;
              if (clause.lastUsedAt === null) return row.lastUsedAt === null;
              return row.lastUsedAt !== null && row.lastUsedAt <= clause.lastUsedAt.lte;
            });
            if (!matched) continue;
          }
          Object.assign(row, args.data);
          count += 1;
        }
        return { count };
      },
      deleteMany: async (args) => {
        const kept = tokens.filter((row) => !(row.accessExpiresAt < args.where.accessExpiresAt.lt));
        const count = tokens.length - kept.length;
        tokens.length = 0;
        tokens.push(...kept);
        return { count };
      },
    },

    user: {
      findUnique: async (args) =>
        args.where.uid === user.uid ? { name: user.name, companyUid: user.companyUid } : null,
      findMany: async (args) =>
        args.where.uid.in.includes(user.uid) ? [{ uid: user.uid, name: user.name }] : [],
    },

    revokeGrantAndTokens: async (uid, reason, at) => {
      const grant = grants.find((row) => row.uid === uid);
      if (grant === undefined) return false;
      grant.isUse = false;
      grant.revokedAt = at;
      grant.revokedReason = reason;
      for (const row of tokens) {
        if (row.grantUid === uid && row.revokedAt === null) row.revokedAt = at;
      }
      return true;
    },
  };

  return { store, seed: { clients, grants, codes, tokens } };
};
