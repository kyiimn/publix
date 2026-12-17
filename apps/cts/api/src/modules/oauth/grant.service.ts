import { prisma } from "@publix/cts-db";
import { ErrorCode, HttpError } from "@publix/core";
import type {
  AgentGrantListQuery,
  AgentGrantResponse,
  AgentGrantUidParam,
  UpdateAgentGrantInput,
} from "@publix/cts-dto";
import { countValidMcpGrants, getCompanyLimits, withCompanyQuotaLock } from "@/lib/scope-assertions";
import { revokeGrant } from "@publix/layout-session";
import { ctsOAuthStore } from "./cts-oauth-store";
import { oauthDb } from "./db";

/** Revocation reasons recorded on a grant. */
export type GrantRevocationReason = "user" | "admin";

/** Grant columns needed to build a response. */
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

/**
 * Grant administration.
 *
 * OAuth clients are global entities (one client serves every tenant), so company
 * isolation is enforced through `agent_grant.companyUid`, never through the
 * client row. Every mutating method resolves the company-owned grant first.
 */
export class AgentGrantService {
  /**
   * Lists grants for a company, optionally narrowed to one delegating user.
   *
   * @param companyUid - Caller's company (isolation boundary).
   * @param query - Optional user filter.
   * @returns Grant metadata joined with client and user names.
   *
   * @example
   * ```typescript
   * const grants = await service.list(companyUid, { userUid });
   * ```
   */
  list = async (companyUid: string, query: AgentGrantListQuery): Promise<AgentGrantResponse[]> => {
    const grants = await oauthDb.grant.findMany({
      where: {
        companyUid,
        ...(query.userUid !== undefined && { userUid: query.userUid }),
      },
      orderBy: { createdAt: "desc" },
    });
    return this.buildResponses(grants);
  };

  /**
   * Updates mutable grant fields.
   *
   * Disabling a grant also revokes its live tokens so audit trails and the
   * token table agree; the resource server would reject them anyway.
   *
   * @param companyUid - Caller's company.
   * @param param - Target grant uid.
   * @param dto - Fields to change.
   * @param scopeUserUid - Optional owner scope for self-service callers.
   * @returns Updated grant metadata.
   * @throws {HttpError} 404 when the grant is outside the company (or owner).
   * @throws {HttpError} 422 `MCP_LIMIT_EXCEEDED` when re-enabling or extending expiry would exceed `mcpLimit`.
   *
   * @example
   * ```typescript
   * await service.update(companyUid, { uid }, { isUse: false });
   * ```
   */
  update = async (
    companyUid: string,
    param: AgentGrantUidParam,
    dto: UpdateAgentGrantInput,
    scopeUserUid?: string,
  ): Promise<AgentGrantResponse> => {
    const current = await this.requireGrant(companyUid, param.uid, scopeUserUid);

    const now = new Date();
    const isActive = (isUse: boolean, revokedAt: Date | null, expiresAt: Date | null): boolean =>
      isUse && revokedAt === null && (expiresAt === null || expiresAt > now);

    const currentlyActive = isActive(current.isUse, current.revokedAt, current.expiresAt);
    const nextIsUse = dto.isUse ?? current.isUse;
    const nextRevokedAt = dto.isUse === true ? null : current.revokedAt;
    const nextExpiresAt =
      dto.expiresAt === undefined
        ? current.expiresAt
        : dto.expiresAt === null
          ? null
          : new Date(dto.expiresAt);
    // 재활성뿐 아니라 "만료 연장"으로 유효해지는 경우도 신규 접속과 동일하게 검사한다.
    const activatesGrant = !currentlyActive && isActive(nextIsUse, nextRevokedAt, nextExpiresAt);

    const data = {
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      // Re-enabling must clear the revocation marker, otherwise the grant
      // stays unusable even though `isUse` is true again.
      ...(dto.isUse === true && { revokedAt: null, revokedReason: null }),
      ...(dto.scopes !== undefined && { scopes: dto.scopes }),
      ...(dto.expiresAt !== undefined && { expiresAt: nextExpiresAt }),
    };

    let row: GrantRow | null = null;
    if (activatesGrant) {
      const { mcpLimit } = await getCompanyLimits(companyUid);
      if (mcpLimit > 0) {
        row = await withCompanyQuotaLock(companyUid, async (tx) => {
          const validCount = await countValidMcpGrants(companyUid, tx);
          if (validCount >= mcpLimit) return null;
          return tx.agentGrant.update({ where: { uid: param.uid }, data });
        });
        if (row === null) {
          throw new HttpError(422, "MCP connection limit exceeded", ErrorCode.MCP_LIMIT_EXCEEDED);
        }
      }
    }

    if (row === null) {
      row = await oauthDb.grant.update({ where: { uid: param.uid }, data });
    }

    if (dto.isUse === false) {
      await revokeGrant(ctsOAuthStore, param.uid, "admin");
    }

    const [response] = await this.buildResponses([row]);
    if (response === undefined) {
      throw new HttpError(404, "Agent grant not found", ErrorCode.NOT_FOUND);
    }
    return response;
  };

  /**
   * Revokes a grant and every token issued under it.
   *
   * @param companyUid - Caller's company.
   * @param param - Target grant uid.
   * @param reason - Recorded revocation reason.
   * @param scopeUserUid - Optional owner scope for self-service callers.
   * @returns Nothing.
   * @throws {HttpError} 404 when the grant is outside the company (or owner).
   *
   * @example
   * ```typescript
   * await service.remove(companyUid, { uid }, "admin");
   * ```
   */
  remove = async (
    companyUid: string,
    param: AgentGrantUidParam,
    reason: GrantRevocationReason,
    scopeUserUid?: string,
  ): Promise<void> => {
    await this.requireGrant(companyUid, param.uid, scopeUserUid);
    await revokeGrant(ctsOAuthStore, param.uid, reason);
  };

  /**
   * Loads a company-owned grant, optionally restricted to one owner.
   *
   * @param companyUid - Caller's company.
   * @param uid - Grant uid.
   * @param scopeUserUid - Optional owner scope.
   * @returns The grant row.
   * @throws {HttpError} 404 when it is outside the company (or owner).
   */
  private requireGrant = async (
    companyUid: string,
    uid: string,
    scopeUserUid?: string,
  ): Promise<GrantRow> => {
    const row = await oauthDb.grant.findFirst({
      where: { uid, companyUid, ...(scopeUserUid !== undefined && { userUid: scopeUserUid }) },
    });
    if (row === null) {
      throw new HttpError(404, "Agent grant not found", ErrorCode.NOT_FOUND);
    }
    return row;
  };

  /**
   * Joins grants with client and user names for API responses.
   *
   * @param grants - Grant rows to map.
   * @returns Response rows in the input order.
   */
  private buildResponses = async (grants: GrantRow[]): Promise<AgentGrantResponse[]> => {
    if (grants.length === 0) return [];

    const [clients, userNames] = await Promise.all([
      oauthDb.client.findMany({
        where: { uid: { in: [...new Set(grants.map((grant) => grant.clientUid))] } },
        select: { uid: true, clientId: true, name: true },
      }),
      this.resolveUserNames(grants.map((grant) => grant.userUid)),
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

  /**
   * Resolves user display names in one query.
   *
   * @param userUids - User uids (duplicates allowed).
   * @returns Map of uid → name.
   */
  private resolveUserNames = async (userUids: string[]): Promise<Map<string, string>> => {
    const unique = [...new Set(userUids)];
    if (unique.length === 0) return new Map();
    const users = await prisma.userInfo.findMany({
      where: { uid: { in: unique } },
      select: { uid: true, name: true },
    });
    return new Map(users.map((user) => [user.uid, user.name]));
  };
}
