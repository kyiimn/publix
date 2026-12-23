import { randomUUID } from "node:crypto";
import { prisma, Prisma, type DocumentTemplate } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertCompanyPlanner,
  assertTitleAnyRole,
  assertTitleRole,
  listAssignedTitleUids,
} from "@/lib/edition-guard";
import { assertTitleOwnership } from "@/lib/scope-assertions";
import { storage } from "@/lib/storage";
import {
  DEFAULT_LIMIT,
  type CreateDocumentTemplateRequest,
  type DocumentTemplateContentResponse,
  type DocumentTemplateListQuery,
  type DocumentTemplateResponse,
  type ReplaceDocumentTemplateContentRequest,
  type UpdateDocumentTemplateRequest,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import {
  calcLockExpiresAt,
  isLockOwnedBySession,
  isLockValid,
} from "@/modules/document/lock";
import { readDocumentTemplateContent } from "./template-content";

const logger = createLogger("DocumentTemplateService");

const formatDocumentTemplate = (row: DocumentTemplate): DocumentTemplateResponse => ({
  uid: row.uid,
  companyUid: row.companyUid,
  titleUid: row.titleUid,
  name: row.name,
  description: row.description,
  sort: row.sort,
  isUse: row.isUse,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const toBuffer = (data: Record<string, unknown>): Buffer =>
  Buffer.from(JSON.stringify(data));

export class DocumentTemplateService {
  private loadOwned = async (
    companyUid: string,
    uid: string,
  ): Promise<DocumentTemplate> => {
    const row = await prisma.documentTemplate.findUnique({ where: { uid } });
    if (row === null || row.companyUid !== companyUid) {
      throw new HttpError(404, "Document template not found", ErrorCode.NOT_FOUND);
    }
    return row;
  };

  private assertWriteAccess = async (
    user: AuthUserEntity,
    titleUid: string | null,
  ): Promise<void> => {
    if (titleUid !== null) {
      await assertTitleRole(user, titleUid, "PLANNER");
      return;
    }
    await assertCompanyPlanner(user);
  };

  private assertReadAccess = async (
    user: AuthUserEntity,
    titleUid: string | null,
  ): Promise<void> => {
    if (titleUid !== null) {
      await assertTitleAnyRole(user, titleUid);
    }
  };

  list = async (
    companyUid: string,
    user: AuthUserEntity,
    query: DocumentTemplateListQuery,
  ): Promise<{
    items: DocumentTemplateResponse[];
    total: number;
    page: number | undefined;
    limit: number | undefined;
  }> => {
    const { page, limit, titleUid, search, scope } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    const base: Prisma.DocumentTemplateWhereInput = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };
    let where: Prisma.DocumentTemplateWhereInput;
    if (titleUid !== undefined) {
      await assertTitleAnyRole(user, titleUid);
      where = { ...base, OR: [{ titleUid: null }, { titleUid }] };
    } else if (scope === "all") {
      const assignedTitleUids = await listAssignedTitleUids(companyUid, user);
      where = {
        ...base,
        OR: [{ titleUid: null }, { titleUid: { in: assignedTitleUids } }],
      };
    } else {
      where = { ...base, titleUid: null };
    }
    const rows = effectiveLimit
      ? await prisma.documentTemplate.findMany({
          where,
          orderBy: [{ sort: "asc" }, { createdAt: "desc" }],
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
        })
      : await prisma.documentTemplate.findMany({
          where,
          orderBy: [{ sort: "asc" }, { createdAt: "desc" }],
        });
    const total = await prisma.documentTemplate.count({ where });
    return { items: rows.map(formatDocumentTemplate), total, page, limit: effectiveLimit };
  };

  getByUid = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<DocumentTemplateResponse> => {
    const row = await this.loadOwned(companyUid, uid);
    await this.assertReadAccess(user, row.titleUid);
    return formatDocumentTemplate(row);
  };

  getContent = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<DocumentTemplateContentResponse> => {
    const row = await this.loadOwned(companyUid, uid);
    await this.assertReadAccess(user, row.titleUid);
    let buffer: Buffer;
    try {
      buffer = await storage.read(row.storageUid);
    } catch (err) {
      logger.error("Failed to read document template content file", {
        uid,
        storageUid: row.storageUid,
        err,
      });
      throw new HttpError(
        500,
        "Document template content is corrupt",
        ErrorCode.INTERNAL_ERROR,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(buffer.toString("utf-8"));
    } catch (err) {
      logger.error("Document template content is invalid JSON", {
        uid,
        storageUid: row.storageUid,
        err,
      });
      throw new HttpError(
        500,
        "Document template content is corrupt",
        ErrorCode.INTERNAL_ERROR,
      );
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      logger.error("Document template content is not a JSON object", {
        uid,
        storageUid: row.storageUid,
      });
      throw new HttpError(500, "Document template content is corrupt", ErrorCode.INTERNAL_ERROR);
    }
    return { data: parsed as Record<string, unknown> };
  };

  create = async (
    companyUid: string,
    user: AuthUserEntity,
    dto: CreateDocumentTemplateRequest,
  ): Promise<DocumentTemplateResponse> => {
    const titleUid = dto.titleUid ?? null;
    if (titleUid !== null) {
      await assertTitleOwnership(companyUid, titleUid);
    }
    await this.assertWriteAccess(user, titleUid);

    const uid = randomUUID();
    const content = toBuffer(dto.data);
    const storageUid = await storage.save(
      "dtp-doc-template",
      companyUid,
      uid,
      content,
      "json",
    );
    try {
      const row = await prisma.documentTemplate.create({
        data: {
          uid,
          companyUid,
          titleUid,
          name: dto.name,
          description: dto.description ?? null,
          storageUid,
          createdUserUid: user.uid,
          updatedUserUid: user.uid,
        },
      });
      logger.log("DocumentTemplate created", { uid });
      return formatDocumentTemplate(row);
    } catch (error) {
      await storage.delete(storageUid).catch((err: unknown) => {
        logger.warn("Failed to clean up document template file", { err, storageUid });
      });
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: UpdateDocumentTemplateRequest,
  ): Promise<DocumentTemplateResponse> => {
    const existing = await this.loadOwned(companyUid, uid);
    await this.assertWriteAccess(user, existing.titleUid);
    try {
      const row = await prisma.documentTemplate.update({
        where: { uid },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.sort !== undefined && { sort: dto.sort }),
          ...(dto.isUse !== undefined && { isUse: dto.isUse }),
          updatedUserUid: user.uid,
        },
      });
      return formatDocumentTemplate(row);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  delete = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<void> => {
    const existing = await this.loadOwned(companyUid, uid);
    await this.assertWriteAccess(user, existing.titleUid);
    const references = await prisma.bookCompositionTemplateItem.count({
      where: { documentTemplateUid: uid },
    });
    if (references > 0) {
      throw new HttpError(
        409,
        "Document template is in use",
        ErrorCode.TEMPLATE_IN_USE,
      );
    }
    try {
      await prisma.documentTemplate.delete({ where: { uid } });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2003"
      ) {
        throw new HttpError(
          409,
          "Document template is in use",
          ErrorCode.TEMPLATE_IN_USE,
        );
      }
      return throwPrismaAsHttpError(error);
    }
    await storage.delete(existing.storageUid).catch((err: unknown) => {
      logger.warn("Failed to delete document template file", {
        err,
        storageUid: existing.storageUid,
      });
    });
    logger.log("DocumentTemplate deleted", { uid });
  };

  lock = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    sessionId: string,
  ): Promise<{ lockExpiresAt: string }> => {
    const existing = await this.loadOwned(companyUid, uid);
    await this.assertWriteAccess(user, existing.titleUid);
    const now = new Date();
    if (isLockValid(existing, now) && !isLockOwnedBySession(existing, user.uid, sessionId, now)) {
      throw new HttpError(
        409,
        "Document template is locked by another user",
        ErrorCode.DOCUMENT_TEMPLATE_LOCKED,
      );
    }
    const lockExpiresAt = calcLockExpiresAt(now);
    const locked = await prisma.documentTemplate.updateMany({
      where: {
        uid,
        companyUid,
        OR: [
          { isLock: false },
          { lockExpiresAt: null },
          { lockExpiresAt: { lte: now } },
          { lockUserUid: user.uid, lockSessionId: sessionId },
        ],
      },
      data: {
        isLock: true,
        lockUserUid: user.uid,
        lockSessionId: sessionId,
        lockExpiresAt,
        updatedUserUid: user.uid,
      },
    });
    if (locked.count === 0) {
      throw new HttpError(
        409,
        "Document template is locked by another user",
        ErrorCode.DOCUMENT_TEMPLATE_LOCKED,
      );
    }
    return { lockExpiresAt: lockExpiresAt.toISOString() };
  };

  heartbeat = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    sessionId: string,
  ): Promise<{ lockExpiresAt: string }> => {
    const existing = await this.loadOwned(companyUid, uid);
    const now = new Date();
    if (!isLockOwnedBySession(existing, user.uid, sessionId, now)) {
      throw new HttpError(
        409,
        "Document template lock is not held by the caller",
        ErrorCode.DOCUMENT_TEMPLATE_LOCKED,
      );
    }
    const lockExpiresAt = calcLockExpiresAt(now);
    const extended = await prisma.documentTemplate.updateMany({
      where: {
        uid,
        companyUid,
        isLock: true,
        lockUserUid: user.uid,
        lockSessionId: sessionId,
        lockExpiresAt: { gt: now },
      },
      data: { lockExpiresAt },
    });
    if (extended.count === 0) {
      throw new HttpError(
        409,
        "Document template lock is not held by the caller",
        ErrorCode.DOCUMENT_TEMPLATE_LOCKED,
      );
    }
    return { lockExpiresAt: lockExpiresAt.toISOString() };
  };

  unlock = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    sessionId: string,
  ): Promise<{ wasLocked: boolean }> => {
    const existing = await this.loadOwned(companyUid, uid);
    const now = new Date();
    const valid = isLockValid(existing, now);
    if (valid && !isLockOwnedBySession(existing, user.uid, sessionId, now)) {
      throw new HttpError(
        409,
        "Document template is locked by another user",
        ErrorCode.DOCUMENT_TEMPLATE_LOCKED,
      );
    }
    const unlocked = await prisma.documentTemplate.updateMany({
      where: {
        uid,
        companyUid,
        ...(valid
          ? { isLock: true, lockUserUid: user.uid, lockSessionId: sessionId }
          : {}),
      },
      data: { isLock: false, lockUserUid: null, lockSessionId: null, lockExpiresAt: null },
    });
    if (unlocked.count === 0) {
      throw new HttpError(
        409,
        "Document template is locked by another user",
        ErrorCode.DOCUMENT_TEMPLATE_LOCKED,
      );
    }
    return { wasLocked: existing.isLock };
  };

  replaceContent = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: ReplaceDocumentTemplateContentRequest,
  ): Promise<DocumentTemplateResponse> => {
    const existing = await this.loadOwned(companyUid, uid);
    await this.assertWriteAccess(user, existing.titleUid);
    const now = new Date();
    if (
      isLockValid(existing, now) &&
      !isLockOwnedBySession(existing, user.uid, dto.sessionId, now)
    ) {
      throw new HttpError(
        409,
        "Document template is locked by another user",
        ErrorCode.DOCUMENT_TEMPLATE_LOCKED,
      );
    }

    const content = toBuffer(dto.data);
    const stagedStorageUid = await storage.save(
      "dtp-doc-template",
      companyUid,
      randomUUID(),
      content,
      "json",
    );
    let previousStorageUid: string;
    let updatedRow: DocumentTemplate;
    try {
      const swapped = await prisma.$transaction(async (tx) => {
        const current = await tx.documentTemplate.findFirst({
          where: { uid, companyUid },
        });
        if (current === null) {
          throw new HttpError(404, "Document template not found", ErrorCode.NOT_FOUND);
        }
        const row = await tx.documentTemplate.update({
          where: { uid },
          data: { storageUid: stagedStorageUid, updatedUserUid: user.uid },
        });
        return { previousStorageUid: current.storageUid, row };
      });
      previousStorageUid = swapped.previousStorageUid;
      updatedRow = swapped.row;
    } catch (error) {
      await storage.delete(stagedStorageUid).catch((err: unknown) => {
        logger.warn("Failed to clean up staged template content", {
          err,
          stagedStorageUid,
        });
      });
      throw error;
    }
    await storage.delete(previousStorageUid).catch((err: unknown) => {
      logger.warn("Failed to clean up previous template content", {
        err,
        storageUid: previousStorageUid,
      });
    });
    return formatDocumentTemplate(updatedRow);
  };

  readContent = async (companyUid: string, templateUid: string): Promise<Buffer> =>
    readDocumentTemplateContent(companyUid, templateUid);
}
