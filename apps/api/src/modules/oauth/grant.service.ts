import * as bcrypt from "bcrypt";
import { prisma } from "@publix/db";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { readIntEnv } from "@/lib/env";
import type {
  AgentGrantListQuery,
  AgentGrantResponse,
  AgentGrantUidParam,
  CreateMachineClientInput,
  IssuedMachineClientResponse,
  MachineClientResponse,
  MachineClientUidParam,
  UpdateAgentGrantInput,
  UpdateMachineClientInput,
} from "@publix/dto";
import { oauthDb } from "./db";
import { revokeGrant } from "./token.service";
import { generateClientId, generateClientSecret, generateGrantUid } from "./token.util";

const SALT_ROUNDS = readIntEnv("PASSWORD_HASH_SALT", 10);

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

/** Revocation reasons recorded on a grant. */
export type GrantRevocationReason = "user" | "admin" | "client-deleted";

/**
 * Grant and machine-client administration.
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
    await this.requireGrant(companyUid, param.uid, scopeUserUid);

    const row = await oauthDb.grant.update({
      where: { uid: param.uid },
      data: {
        ...(dto.isUse !== undefined && { isUse: dto.isUse }),
        // Re-enabling must clear the revocation marker, otherwise the grant
        // stays unusable even though `isUse` is true again.
        ...(dto.isUse === true && { revokedAt: null, revokedReason: null }),
        ...(dto.scopes !== undefined && { scopes: dto.scopes }),
        ...(dto.expiresAt !== undefined && {
          expiresAt: dto.expiresAt === null ? null : new Date(dto.expiresAt),
        }),
      },
    });

    if (dto.isUse === false) {
      await revokeGrant(param.uid, "admin");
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
    await revokeGrant(param.uid, reason);
  };

  /**
   * Issues a confidential machine client plus its 1:1 delegating grant.
   *
   * @param companyUid - Caller's company.
   * @param dto - Delegating user, name, and scopes.
   * @param createdByUserUid - Administrator who issued the client.
   * @returns Client metadata plus the one-time plaintext secret.
   * @throws {HttpError} 404 when the delegating user is missing or outside the company.
   *
   * @example
   * ```typescript
   * const issued = await service.createMachineClient(companyUid, dto, adminUid);
   * ```
   */
  createMachineClient = async (
    companyUid: string,
    dto: CreateMachineClientInput,
    createdByUserUid: string,
  ): Promise<IssuedMachineClientResponse> => {
    const user = await prisma.userInfo.findUnique({
      where: { uid: dto.userUid },
      select: { name: true, dept: { select: { companyUid: true } } },
    });
    if (user === null || user.dept.companyUid !== companyUid) {
      throw new HttpError(404, "User not found", ErrorCode.USER_NOT_FOUND);
    }

    const clientSecret = generateClientSecret();
    const clientSecretHash = await bcrypt.hash(clientSecret, SALT_ROUNDS);
    const now = new Date();

    const created = await prisma.$transaction(async (tx) => {
      const client = await tx.oAuthClient.create({
        data: {
          clientId: generateClientId(),
          clientSecretHash,
          name: dto.name,
          redirectUris: [],
          grantTypes: ["client_credentials", "refresh_token"],
          tokenAuthMethod: "client_secret_basic",
          registrationSource: "admin",
          isMachine: true,
          createdByUserUid,
        },
        select: { uid: true, clientId: true, name: true, createdAt: true },
      });
      const grant = await tx.agentGrant.create({
        data: {
          uid: generateGrantUid(),
          clientUid: client.uid,
          companyUid,
          userUid: dto.userUid,
          scopes: dto.scopes,
          consentedAt: now,
        },
        select: { uid: true },
      });
      return { client, grant };
    });

    return {
      uid: created.client.uid,
      clientId: created.client.clientId,
      name: created.client.name,
      scopes: dto.scopes,
      isUse: true,
      userUid: dto.userUid,
      userName: user.name,
      grantUid: created.grant.uid,
      lastUsedAt: null,
      createdAt: created.client.createdAt.toISOString(),
      clientSecret,
    };
  };

  /**
   * Lists machine clients that delegate to someone in the company.
   *
   * @param companyUid - Caller's company.
   * @returns Machine clients with their grant metadata.
   *
   * @example
   * ```typescript
   * const clients = await service.listMachineClients(companyUid);
   * ```
   */
  listMachineClients = async (companyUid: string): Promise<MachineClientResponse[]> => {
    const grants = await oauthDb.grant.findMany({
      where: { companyUid },
      orderBy: { createdAt: "desc" },
    });
    if (grants.length === 0) return [];

    const clients = await oauthDb.client.findMany({
      where: { uid: { in: [...new Set(grants.map((grant) => grant.clientUid))] }, isMachine: true },
      select: { uid: true, clientId: true, name: true, isUse: true, createdAt: true },
    });
    const userNames = await this.resolveUserNames(grants.map((grant) => grant.userUid));
    const clientByUid = new Map(clients.map((client) => [client.uid, client]));

    // Iterate grants (already ordered) so the response keeps the same ordering
    // as the grant list instead of the unordered client query.
    const result: MachineClientResponse[] = [];
    for (const grant of grants) {
      const client = clientByUid.get(grant.clientUid);
      if (client === undefined) continue;
      result.push({
        uid: client.uid,
        clientId: client.clientId,
        name: client.name,
        scopes: grant.scopes,
        isUse: client.isUse,
        userUid: grant.userUid,
        userName: userNames.get(grant.userUid) ?? null,
        grantUid: grant.uid,
        lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
        createdAt: client.createdAt.toISOString(),
      });
    }
    return result;
  };

  /**
   * Enables or disables a machine client.
   *
   * @param companyUid - Caller's company.
   * @param param - Target client uid.
   * @param dto - `isUse` flag.
   * @returns Updated client metadata.
   * @throws {HttpError} 404 when the client has no grant in the company.
   *
   * @example
   * ```typescript
   * await service.setMachineClientEnabled(companyUid, { uid }, { isUse: false });
   * ```
   */
  setMachineClientEnabled = async (
    companyUid: string,
    param: MachineClientUidParam,
    dto: UpdateMachineClientInput,
  ): Promise<MachineClientResponse> => {
    await this.requireCompanyClient(companyUid, param.uid);
    await oauthDb.client.update({ where: { uid: param.uid }, data: { isUse: dto.isUse } });

    const updated = (await this.listMachineClients(companyUid)).find(
      (client) => client.uid === param.uid,
    );
    if (updated === undefined) {
      throw new HttpError(404, "Machine client not found", ErrorCode.NOT_FOUND);
    }
    return updated;
  };

  /**
   * Revokes a machine client: its grants, its tokens, then the client row.
   *
   * The row is disabled rather than deleted so audit history keeps a stable
   * identifier.
   *
   * @param companyUid - Caller's company.
   * @param param - Target client uid.
   * @returns The revoked client's public `client_id` (for audit metadata).
   * @throws {HttpError} 404 when the client has no grant in the company.
   *
   * @example
   * ```typescript
   * const clientId = await service.removeMachineClient(companyUid, { uid });
   * ```
   */
  removeMachineClient = async (
    companyUid: string,
    param: MachineClientUidParam,
  ): Promise<string> => {
    const grants = await this.requireCompanyClient(companyUid, param.uid);
    for (const grant of grants) {
      await revokeGrant(grant.uid, "client-deleted");
    }
    const client = await oauthDb.client.findUnique({
      where: { uid: param.uid },
      select: { clientId: true },
    });
    await oauthDb.client.update({ where: { uid: param.uid }, data: { isUse: false } });
    return client?.clientId ?? param.uid;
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
   * Confirms a client has at least one grant inside the company.
   *
   * @param companyUid - Caller's company.
   * @param clientUid - Client row uid.
   * @returns The company-owned grants for that client.
   * @throws {HttpError} 404 when the client is outside the company.
   */
  private requireCompanyClient = async (
    companyUid: string,
    clientUid: string,
  ): Promise<{ uid: string }[]> => {
    const grants = await oauthDb.grant.findMany({
      where: { clientUid, companyUid },
      select: { uid: true },
    });
    if (grants.length === 0) {
      throw new HttpError(404, "Machine client not found", ErrorCode.NOT_FOUND);
    }
    return grants;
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
        select: { uid: true, clientId: true, name: true, isMachine: true },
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
        isMachine: client?.isMachine ?? false,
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
