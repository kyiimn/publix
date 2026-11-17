import * as bcrypt from "bcrypt";
import { prisma } from "@publix/db";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";

/** Identity resolved from a verified agent credential. */
export type VerifiedAgent = {
  agentUid: string;
  keyId: string;
  userUid: string;
  userName: string;
  companyUid: string;
  scopes: string[];
};

/**
 * Authenticates an agent directly from its long-lived access key and secret.
 *
 * This is the end-user path for web-hosted MCP connectors (ChatGPT/Claude/
 * Gemini): the credential is sent verbatim on every request and compared
 * against the stored bcrypt hash. Identity (company/user/scope) is re-derived
 * from the database on each call, so a disabled or expired credential is
 * rejected immediately — no token exchange or JWT is involved.
 *
 * @param keyId - The credential access key (sent as `X-Agent-Key-Id` or HTTP
 *   Basic username).
 * @param secret - The credential secret in plaintext (sent as `X-Agent-Secret`
 *   or HTTP Basic password).
 * @returns The delegating user + agent identity for the request.
 * @throws {HttpError} 401 for a missing/unknown key or a wrong secret; 403 when
 *   the credential is disabled or expired.
 *
 * @example
 * ```typescript
 * const agent = await verifyAgentCredentials("ag_xxx", "secret-123");
 * ```
 */
export const verifyAgentCredentials = async (
  keyId: string,
  secret: string,
): Promise<VerifiedAgent> => {
  if (keyId === "" || secret === "") {
    throw new HttpError(401, "Agent credentials required", ErrorCode.INVALID_TOKEN);
  }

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
