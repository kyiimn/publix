import { prisma } from "@publix/dtp-db";
import type { OAuthQuotaPort, OAuthStore } from "@publix/layout-session";
import { getCompanyLimits, withCompanyQuotaLock } from "@/lib/scope-assertions";
import { oauthDb } from "./db";

export const dtpOAuthStore: OAuthStore = {
  client: {
    findUnique: async (args) => {
      const { clientId, uid } = args.where;
      if (clientId !== undefined) return oauthDb.client.findUnique({ where: { clientId } });
      if (uid !== undefined) return oauthDb.client.findUnique({ where: { uid } });
      return null;
    },
    findMany: (args) =>
      oauthDb.client.findMany({
        ...(args.where !== undefined && { where: args.where }),
      }),
    count: () => oauthDb.client.count(),
    create: (args) =>
      oauthDb.client.create({
        data: args.data,
        select: {
          uid: true,
          clientId: true,
          name: true,
          redirectUris: true,
          grantTypes: true,
          createdAt: true,
        },
      }),
  },
  grant: {
    findUnique: async (args) => {
      const { uid, clientUid_userUid } = args.where;
      if (uid !== undefined) return oauthDb.grant.findUnique({ where: { uid } });
      if (clientUid_userUid !== undefined) {
        return oauthDb.grant.findUnique({ where: { clientUid_userUid } });
      }
      return null;
    },
    findFirst: (args) => oauthDb.grant.findFirst({ where: args.where }),
    findMany: (args) =>
      oauthDb.grant.findMany({
        where: args.where,
        ...(args.orderBy !== undefined && { orderBy: args.orderBy }),
      }),
    upsert: (args) =>
      oauthDb.grant.upsert({
        where: args.where,
        create: args.create,
        update: args.update,
        select: { uid: true },
      }),
    update: (args) => oauthDb.grant.update({ where: args.where, data: args.data }),
    updateMany: (args) => oauthDb.grant.updateMany({ where: args.where, data: args.data }),
    count: (args) => oauthDb.grant.count({ where: args.where }),
  },
  code: {
    create: (args) => oauthDb.code.create({ data: args.data }),
    findUnique: (args) => oauthDb.code.findUnique({ where: args.where }),
    updateMany: (args) => oauthDb.code.updateMany({ where: args.where, data: args.data }),
    deleteMany: (args) => oauthDb.code.deleteMany({ where: args.where }),
  },
  token: {
    create: (args) => oauthDb.token.create({ data: args.data }),
    findUnique: async (args) => {
      const { accessTokenHash, refreshTokenHash } = args.where;
      if (accessTokenHash !== undefined) {
        return oauthDb.token.findUnique({ where: { accessTokenHash } });
      }
      if (refreshTokenHash !== undefined) {
        return oauthDb.token.findUnique({ where: { refreshTokenHash } });
      }
      return null;
    },
    updateMany: (args) => oauthDb.token.updateMany({ where: args.where, data: args.data }),
    deleteMany: (args) => oauthDb.token.deleteMany({ where: args.where }),
  },
  user: {
    findUnique: (args) =>
      prisma.user.findUnique({
        where: { uid: args.where.uid },
        select: { name: true, companyUid: true },
      }),
    findMany: (args) =>
      prisma.user.findMany({
        where: { uid: { in: args.where.uid.in } },
        select: { uid: true, name: true },
      }),
  },
  revokeGrantAndTokens: async (uid, reason, at) => {
    const [grantResult] = await prisma.$transaction([
      oauthDb.grant.updateMany({
        where: { uid },
        data: { isUse: false, revokedAt: at, revokedReason: reason },
      }),
      oauthDb.token.updateMany({
        where: { grantUid: uid, revokedAt: null },
        data: { revokedAt: at },
      }),
    ]);
    return grantResult.count > 0;
  },
};

export const dtpOAuthQuota: OAuthQuotaPort = {
  getMcpLimit: async (companyUid) => (await getCompanyLimits(companyUid)).mcpLimit,
  withQuotaLock: (companyUid, fn) =>
    withCompanyQuotaLock(companyUid, async (tx) =>
      fn({
        grant: {
          findUnique: async (args) => {
            const { uid, clientUid_userUid } = args.where;
            if (uid !== undefined) return tx.agentGrant.findUnique({ where: { uid } });
            if (clientUid_userUid !== undefined) {
              return tx.agentGrant.findUnique({ where: { clientUid_userUid } });
            }
            return null;
          },
          upsert: (args) =>
            tx.agentGrant.upsert({
              where: args.where,
              create: args.create,
              update: args.update,
              select: { uid: true },
            }),
          update: (args) => tx.agentGrant.update({ where: args.where, data: args.data }),
          count: (args) => tx.agentGrant.count({ where: args.where }),
        },
      }),
    ),
};
