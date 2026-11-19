import { prisma } from "@publix/cts-db";

/**
 * Prisma delegates for the OAuth tables.
 *
 * Prisma derives accessor names mechanically (`OAuthClient` → `oAuthClient`),
 * which reads poorly at call sites. This map gives the module one place where
 * those names are spelled, instead of scattering `prisma.oAuth…` everywhere.
 */
export const oauthDb = {
  client: prisma.oAuthClient,
  grant: prisma.agentGrant,
  code: prisma.oAuthAuthorizationCode,
  token: prisma.oAuthToken,
} as const;
