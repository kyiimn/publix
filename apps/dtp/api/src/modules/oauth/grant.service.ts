import { prisma } from "@publix/dtp-db";
import { ErrorCode, HttpError } from "@publix/core";
import type { AgentGrantResponse, AgentGrantUidParam } from "@publix/dtp-dto";
import { revokeGrant } from "@publix/layout-session";
import { dtpOAuthStore } from "./dtp-oauth-store";
import { oauthDb } from "./db";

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
};

export class AgentGrantService {
  list = async (companyUid: string, userUid: string): Promise<AgentGrantResponse[]> => {
    const grants = await oauthDb.grant.findMany({
      where: { companyUid, userUid },
      orderBy: { createdAt: "desc" },
    });
    return this._buildResponses(grants);
  };

  remove = async (
    companyUid: string,
    param: AgentGrantUidParam,
    userUid: string,
  ): Promise<void> => {
    const row = await oauthDb.grant.findFirst({
      where: { uid: param.uid, companyUid, userUid },
    });
    if (row === null) {
      throw new HttpError(404, "에이전트 연결 승인을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    await revokeGrant(dtpOAuthStore, param.uid, "user");
  };

  private _buildResponses = async (grants: GrantRow[]): Promise<AgentGrantResponse[]> => {
    if (grants.length === 0) return [];

    const [clients, userNames] = await Promise.all([
      oauthDb.client.findMany({
        where: { uid: { in: [...new Set(grants.map((grant) => grant.clientUid))] } },
        select: { uid: true, clientId: true, name: true },
      }),
      this._resolveUserNames(grants.map((grant) => grant.userUid)),
    ]);
    const clientByUid = new Map(clients.map((client) => [client.uid, client]));

    return grants.map((grant) => {
      const client = clientByUid.get(grant.clientUid);
      return {
        uid: grant.uid,
        clientUid: grant.clientUid,
        clientId: client?.clientId ?? "",
        clientName: client?.name ?? "",
        userUid: grant.userUid,
        userName: userNames.get(grant.userUid) ?? null,
        scopes: grant.scopes,
        isUse: grant.isUse,
        expiresAt: grant.expiresAt?.toISOString() ?? null,
        lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
        consentedAt: grant.consentedAt.toISOString(),
        revokedAt: grant.revokedAt?.toISOString() ?? null,
        revokedReason: grant.revokedReason,
        createdAt: grant.createdAt.toISOString(),
      };
    });
  };

  private _resolveUserNames = async (userUids: string[]): Promise<Map<string, string>> => {
    const unique = [...new Set(userUids)];
    if (unique.length === 0) return new Map();
    const users = await prisma.user.findMany({
      where: { uid: { in: unique } },
      select: { uid: true, name: true },
    });
    return new Map(users.map((user) => [user.uid, user.name]));
  };
}
