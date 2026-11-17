import { randomUUID } from "node:crypto";

/**
 * Minimal in-memory stand-in for the OAuth tables, used only by integration
 * tests that exercise the real SDK handlers and token service over HTTP.
 *
 * It implements exactly the query shapes the OAuth services issue — no more —
 * so a new query shape surfaces as a test failure instead of being silently
 * "matched" by a permissive fake.
 */

type ClientRow = {
  uid: string;
  clientId: string;
  clientSecretHash: string | null;
  name: string;
  redirectUris: string[];
  grantTypes: string[];
  tokenAuthMethod: string;
  registrationSource: string;
  isMachine: boolean;
  isUse: boolean;
  createdByUserUid: string | null;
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

/**
 * Creates an isolated OAuth store plus the Prisma surface the services touch.
 *
 * @param user - Delegating user returned by `userInfo.findUnique`.
 * @returns `{ oauthDb, prisma, seed }` where `seed` exposes raw arrays for assertions.
 *
 * @example
 * ```typescript
 * const store = createMemoryOAuthStore({ uid: "user-1", name: "홍길동", companyUid: "company-1" });
 * ```
 */
export const createMemoryOAuthStore = (user: MemoryUser) => {
  const clients: ClientRow[] = [];
  const grants: GrantRow[] = [];
  const codes: CodeRow[] = [];
  const tokens: TokenRow[] = [];

  const now = (): Date => new Date();

  const oauthDb = {
    client: {
      findUnique: async (args: { where: { clientId?: string; uid?: string } }) => {
        const { clientId, uid } = args.where;
        return (
          clients.find(
            (row) => (clientId !== undefined && row.clientId === clientId) || (uid !== undefined && row.uid === uid),
          ) ?? null
        );
      },
      count: async () => clients.length,
      create: async (args: { data: Partial<ClientRow>; select?: unknown }) => {
        const row: ClientRow = {
          uid: randomUUID(),
          clientId: args.data.clientId ?? `mcp_${randomUUID()}`,
          clientSecretHash: args.data.clientSecretHash ?? null,
          name: args.data.name ?? "client",
          redirectUris: args.data.redirectUris ?? [],
          grantTypes: args.data.grantTypes ?? [],
          tokenAuthMethod: args.data.tokenAuthMethod ?? "none",
          registrationSource: args.data.registrationSource ?? "dcr",
          isMachine: args.data.isMachine ?? false,
          isUse: args.data.isUse ?? true,
          createdByUserUid: args.data.createdByUserUid ?? null,
          createdAt: now(),
          updatedAt: now(),
        };
        clients.push(row);
        return row;
      },
      update: async (args: { where: { uid: string }; data: Partial<ClientRow> }) => {
        const row = clients.find((candidate) => candidate.uid === args.where.uid);
        if (row === undefined) throw new Error("client not found");
        Object.assign(row, args.data, { updatedAt: now() });
        return row;
      },
      findMany: async (args: { where?: { uid?: { in: string[] }; isMachine?: boolean } }) => {
        const inList = args.where?.uid?.in;
        return clients.filter(
          (row) =>
            (inList === undefined || inList.includes(row.uid)) &&
            (args.where?.isMachine === undefined || row.isMachine === args.where.isMachine),
        );
      },
    },

    grant: {
      findUnique: async (args: {
        where: { uid?: string; clientUid_userUid?: { clientUid: string; userUid: string } };
      }) => {
        const { uid, clientUid_userUid } = args.where;
        return (
          grants.find((row) =>
            uid !== undefined
              ? row.uid === uid
              : row.clientUid === clientUid_userUid?.clientUid && row.userUid === clientUid_userUid?.userUid,
          ) ?? null
        );
      },
      findFirst: async (args: { where: { clientUid: string }; orderBy?: unknown }) =>
        grants.find((row) => row.clientUid === args.where.clientUid) ?? null,
      findMany: async (args: { where: { companyUid: string; userUid?: string } }) =>
        grants.filter(
          (row) =>
            row.companyUid === args.where.companyUid &&
            (args.where.userUid === undefined || row.userUid === args.where.userUid),
        ),
      upsert: async (args: {
        where: { clientUid_userUid: { clientUid: string; userUid: string } };
        create: Partial<GrantRow>;
        update: Partial<GrantRow>;
        select?: unknown;
      }) => {
        const existing = grants.find(
          (row) =>
            row.clientUid === args.where.clientUid_userUid.clientUid &&
            row.userUid === args.where.clientUid_userUid.userUid,
        );
        if (existing !== undefined) {
          Object.assign(existing, args.update, { updatedAt: now() });
          return { uid: existing.uid };
        }
        const row: GrantRow = {
          uid: args.create.uid ?? randomUUID(),
          clientUid: args.create.clientUid ?? "",
          companyUid: args.create.companyUid ?? "",
          userUid: args.create.userUid ?? "",
          scopes: args.create.scopes ?? [],
          isUse: args.create.isUse ?? true,
          expiresAt: args.create.expiresAt ?? null,
          lastUsedAt: null,
          consentedAt: args.create.consentedAt ?? now(),
          revokedAt: args.create.revokedAt ?? null,
          revokedReason: args.create.revokedReason ?? null,
          createdAt: now(),
          updatedAt: now(),
        };
        grants.push(row);
        return { uid: row.uid };
      },
      update: async (args: { where: { uid: string }; data: Partial<GrantRow> }) => {
        const row = grants.find((candidate) => candidate.uid === args.where.uid);
        if (row === undefined) throw new Error("grant not found");
        Object.assign(row, args.data, { updatedAt: now() });
        return row;
      },
      updateMany: async (args: { where: Record<string, unknown>; data: Partial<GrantRow> }) => {
        const target = args.where.uid as string | undefined;
        let count = 0;
        for (const row of grants) {
          if (target !== undefined && row.uid !== target) continue;
          Object.assign(row, args.data);
          count += 1;
        }
        return { count };
      },
    },

    code: {
      create: async (args: { data: Omit<CodeRow, "usedAt" | "createdAt"> }) => {
        const row: CodeRow = { usedAt: null, createdAt: now(), ...args.data };
        codes.push(row);
        return row;
      },
      findUnique: async (args: { where: { codeHash: string } }) =>
        codes.find((row) => row.codeHash === args.where.codeHash) ?? null,
      updateMany: async (args: {
        where: { codeHash: string; usedAt: null };
        data: { usedAt: Date };
      }) => {
        const row = codes.find(
          (candidate) => candidate.codeHash === args.where.codeHash && candidate.usedAt === null,
        );
        if (row === undefined) return { count: 0 };
        row.usedAt = args.data.usedAt;
        return { count: 1 };
      },
    },

    token: {
      create: async (args: { data: Omit<TokenRow, "uid" | "lastUsedAt" | "rotatedAt" | "revokedAt" | "createdAt"> }) => {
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
      findUnique: async (args: {
        where: { accessTokenHash?: string; refreshTokenHash?: string };
      }) => {
        const { accessTokenHash, refreshTokenHash } = args.where;
        return (
          tokens.find(
            (row) =>
              (accessTokenHash !== undefined && row.accessTokenHash === accessTokenHash) ||
              (refreshTokenHash !== undefined && row.refreshTokenHash === refreshTokenHash),
          ) ?? null
        );
      },
      updateMany: async (args: { where: Record<string, unknown>; data: Partial<TokenRow> }) => {
        const where = args.where;
        const hashClauses = Array.isArray(where.OR)
          ? (where.OR as { accessTokenHash?: string; refreshTokenHash?: string }[])
          : undefined;
        let count = 0;
        for (const row of tokens) {
          if (typeof where.uid === "string" && row.uid !== where.uid) continue;
          if (
            hashClauses !== undefined &&
            !hashClauses.some(
              (clause) =>
                (clause.accessTokenHash !== undefined && row.accessTokenHash === clause.accessTokenHash) ||
                (clause.refreshTokenHash !== undefined && row.refreshTokenHash === clause.refreshTokenHash),
            )
          ) {
            continue;
          }
          if (typeof where.tokenFamilyId === "string" && row.tokenFamilyId !== where.tokenFamilyId) continue;
          if (typeof where.grantUid === "string" && row.grantUid !== where.grantUid) continue;
          if (where.rotatedAt === null && row.rotatedAt !== null) continue;
          if (where.revokedAt === null && row.revokedAt !== null) continue;
          Object.assign(row, args.data);
          count += 1;
        }
        return { count };
      },
    },
  };

  return {
    oauthDb,
    prisma: {
      userInfo: {
        findUnique: async () => ({
          name: user.name,
          dept: { companyUid: user.companyUid },
        }),
        findMany: async () => [{ uid: user.uid, name: user.name }],
      },
      $transaction: async (operations: Promise<unknown>[]) => Promise.all(operations),
    },
    seed: { clients, grants, codes, tokens },
  };
};
