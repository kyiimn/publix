import { prisma } from "@publix/dtp-db";

export const oauthDb = {
  client: prisma.oAuthClient,
  grant: prisma.agentGrant,
  code: prisma.oAuthAuthorizationCode,
  token: prisma.oAuthToken,
} as const;
