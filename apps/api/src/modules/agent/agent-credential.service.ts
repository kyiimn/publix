import { randomBytes, randomUUID } from "node:crypto";
import * as bcrypt from "bcrypt";
import { prisma } from "@publix/db";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import type {
  AgentCredentialListQuery,
  AgentCredentialResponse,
  AgentCredentialUidParam,
  CreateAgentCredentialInput,
  IssuedAgentCredentialResponse,
  UpdateAgentCredentialInput,
} from "@publix/dto";

const SALT_ROUNDS = Number(process.env.PASSWORD_HASH_SALT ?? 10);

const SAFE_SELECT = {
  uid: true,
  userUid: true,
  name: true,
  keyId: true,
  scopes: true,
  isUse: true,
  expiresAt: true,
  lastUsedAt: true,
  createdAt: true,
} as const;

type CredentialRow = {
  uid: string;
  userUid: string;
  name: string;
  keyId: string;
  scopes: string[];
  isUse: boolean;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
};

const toResponse = (row: CredentialRow, userName: string | null): AgentCredentialResponse => ({
  uid: row.uid,
  userUid: row.userUid,
  userName,
  name: row.name,
  keyId: row.keyId,
  scopes: row.scopes,
  isUse: row.isUse,
  expiresAt: row.expiresAt?.toISOString() ?? null,
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

/**
 * CRUD for user-owned agent credentials (D-19, D-26).
 *
 * The plaintext secret exists only in the issuance response; the database holds
 * a bcrypt hash. Every query is company-scoped.
 */
export class AgentCredentialService {
  /**
   * Lists credentials for a company, optionally for one delegating user.
   *
   * @param companyUid - Caller's company (isolation boundary).
   * @param query - Optional user filter.
   * @returns Credential metadata without secrets.
   *
   * @example
   * ```typescript
   * const items = await service.list(companyUid, { userUid: "user-1" });
   * ```
   */
  list = async (
    companyUid: string,
    query: AgentCredentialListQuery,
  ): Promise<AgentCredentialResponse[]> => {
    const rows = await prisma.agentCredential.findMany({
      where: {
        companyUid,
        ...(query.userUid !== undefined && { userUid: query.userUid }),
      },
      select: SAFE_SELECT,
      orderBy: { createdAt: "desc" },
    });
    const names = await this.resolveUserNames(rows.map((row) => row.userUid));
    return rows.map((row) => toResponse(row, names.get(row.userUid) ?? null));
  };

  /**
   * Issues a credential and returns the one-time plaintext secret.
   *
   * @param companyUid - Caller's company.
   * @param dto - Delegating user, name, scopes, optional expiry.
   * @returns Credential metadata plus `secret`.
   * @throws {HttpError} 404 when the delegating user is missing or belongs to
   *   another company.
   *
   * @example
   * ```typescript
   * const issued = await service.create(companyUid, { userUid, name: "에이전트" });
   * ```
   */
  create = async (
    companyUid: string,
    dto: CreateAgentCredentialInput,
  ): Promise<IssuedAgentCredentialResponse> => {
    const user = await prisma.userInfo.findUnique({
      where: { uid: dto.userUid },
      select: { name: true, dept: { select: { companyUid: true } } },
    });
    if (user === null || user.dept.companyUid !== companyUid) {
      throw new HttpError(404, "User not found", ErrorCode.USER_NOT_FOUND);
    }

    const secret = randomBytes(32).toString("base64url");
    const secretHash = await bcrypt.hash(secret, SALT_ROUNDS);
    const row = await prisma.agentCredential.create({
      data: {
        companyUid,
        userUid: dto.userUid,
        name: dto.name,
        keyId: `ag_${randomUUID()}`,
        secretHash,
        scopes: dto.scopes,
        ...(dto.expiresAt !== undefined && dto.expiresAt !== null
          ? { expiresAt: new Date(dto.expiresAt) }
          : {}),
      },
      select: SAFE_SELECT,
    });
    return { ...toResponse(row, user.name), secret };
  };

  /**
   * Updates mutable credential metadata.
   *
   * @param companyUid - Caller's company.
   * @param param - Target credential uid.
   * @param dto - Fields to change.
   * @param userUid - Optional delegating-user scope; restricts the target to the
   *   caller's own credentials (self-service).
   * @returns Updated credential metadata.
   * @throws {HttpError} 404 when the credential is not in the company (or not
   *   owned by the scoped user).
   *
   * @example
   * ```typescript
   * await service.update(companyUid, { uid }, { isUse: false });
   * ```
   */
  update = async (
    companyUid: string,
    param: AgentCredentialUidParam,
    dto: UpdateAgentCredentialInput,
    userUid?: string,
  ): Promise<AgentCredentialResponse> => {
    const existing = await this.requireCredential(companyUid, param.uid, userUid);
    const row = await prisma.agentCredential.update({
      where: { uid: param.uid },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.scopes !== undefined && { scopes: dto.scopes }),
        ...(dto.isUse !== undefined && { isUse: dto.isUse }),
        ...(dto.expiresAt !== undefined && {
          expiresAt: dto.expiresAt === null ? null : new Date(dto.expiresAt),
        }),
      },
      select: SAFE_SELECT,
    });
    const userName = await this.resolveUserName(existing.userUid);
    return toResponse(row, userName);
  };

  /**
   * Permanently deletes a credential.
   *
   * @param companyUid - Caller's company.
   * @param param - Target credential uid.
   * @param userUid - Optional delegating-user scope; restricts the target to the
   *   caller's own credentials (self-service).
   * @returns Nothing.
   * @throws {HttpError} 404 when the credential is not in the company (or not
   *   owned by the scoped user).
   *
   * @example
   * ```typescript
   * await service.remove(companyUid, { uid });
   * ```
   */
  remove = async (
    companyUid: string,
    param: AgentCredentialUidParam,
    userUid?: string,
  ): Promise<void> => {
    await this.requireCredential(companyUid, param.uid, userUid);
    await prisma.agentCredential.delete({ where: { uid: param.uid } });
  };

  private requireCredential = async (
    companyUid: string,
    uid: string,
    userUid?: string,
  ): Promise<CredentialRow> => {
    const row = await prisma.agentCredential.findFirst({
      where: { uid, companyUid, ...(userUid !== undefined && { userUid }) },
      select: SAFE_SELECT,
    });
    if (row === null) {
      throw new HttpError(404, "Agent credential not found", ErrorCode.NOT_FOUND);
    }
    return row;
  };

  private resolveUserNames = async (userUids: string[]): Promise<Map<string, string>> => {
    const unique = [...new Set(userUids)];
    if (unique.length === 0) return new Map();
    const users = await prisma.userInfo.findMany({
      where: { uid: { in: unique } },
      select: { uid: true, name: true },
    });
    return new Map(users.map((user) => [user.uid, user.name]));
  };

  private resolveUserName = async (userUid: string): Promise<string | null> =>
    (await this.resolveUserNames([userUid])).get(userUid) ?? null;
}
