import { randomUUID } from "node:crypto";
import { prisma, Prisma, type DocumentTemplate } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertCompanyPlanner,
  assertTitleRole,
} from "@/lib/edition-guard";
import { assertTitleOwnership } from "@/lib/scope-assertions";
import { storage } from "@/lib/storage";
import {
  DEFAULT_LIMIT,
  type CreateDocumentTemplateRequest,
  type DocumentTemplateListQuery,
  type DocumentTemplateResponse,
  type ReplaceDocumentTemplateContentRequest,
  type UpdateDocumentTemplateRequest,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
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
      await assertTitleRole(user, titleUid, "VIEWER");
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
    const { page, limit, titleUid, search } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    if (titleUid !== undefined) {
      await assertTitleRole(user, titleUid, "VIEWER");
    }
    const where = {
      companyUid,
      ...(titleUid === undefined
        ? { titleUid: null }
        : { OR: [{ titleUid: null }, { titleUid }] }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };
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
    const references = await prisma.editionCompositionTemplateItem.count({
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

  replaceContent = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: ReplaceDocumentTemplateContentRequest,
  ): Promise<DocumentTemplateResponse> => {
    const existing = await this.loadOwned(companyUid, uid);
    await this.assertWriteAccess(user, existing.titleUid);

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
