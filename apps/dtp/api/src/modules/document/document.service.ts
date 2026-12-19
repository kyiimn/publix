import { randomUUID } from "node:crypto";
import { acquireDocumentContentLock, Prisma, prisma, type Document } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import {
  assertEditionAction,
  assertEditionEditable,
  assertEditionMutable,
  listViewableEditionUids,
  loadEditionOwned,
} from "@/lib/edition-guard";
import { assertOutputPresetOwnership } from "@/lib/scope-assertions";
import { storage } from "@/lib/storage";
import {
  DEFAULT_LIMIT,
  type ContentPutRequest,
  type CreateDocumentExportRequest,
  type CreateDocumentRequest,
  type DocumentContentResponse,
  type DocumentListQuery,
  type DocumentResponse,
  type EditionStatus,
  type OutputJobCreatedResponse,
  type UpdateDocumentRequest,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { scanAssetPlacements } from "./content-scanner";
import { calcLockExpiresAt, isLockValid } from "./lock";

const logger = createLogger("DocumentService");

export const formatDocument = (doc: Document): DocumentResponse => ({
  uid: doc.uid,
  companyUid: doc.companyUid,
  editionUid: doc.editionUid,
  title: doc.title,
  storageUid: doc.storageUid,
  version: doc.version,
  isLock: doc.isLock,
  lockUserUid: doc.lockUserUid,
  lockExpiresAt: doc.lockExpiresAt ? doc.lockExpiresAt.toISOString() : null,
  createdUserUid: doc.createdUserUid,
  updatedUserUid: doc.updatedUserUid,
  createdAt: doc.createdAt.toISOString(),
  updatedAt: doc.updatedAt.toISOString(),
});

const isAdmin = (user: AuthUserEntity): boolean =>
  user.companyRole === "OWNER" || user.companyRole === "ADMIN";

const resolveExportAction = (status: EditionStatus) => {
  if (status === "DRAFT" || status === "IN_REVIEW") return "EXPORT_PROOF" as const;
  if (status === "APPROVED") return "EXPORT_FINAL" as const;
  if (status === "PUBLISHED") return "EXPORT_RERUN" as const;
  throw new HttpError(409, "Archived editions cannot be exported", ErrorCode.EDITION_STATUS_CONFLICT);
};

export class DocumentService {
  private loadDocumentOwned = async (companyUid: string, uid: string): Promise<Document> => {
    const doc = await prisma.document.findUnique({ where: { uid } });
    if (!doc || doc.companyUid !== companyUid) {
      throw new HttpError(404, "Document not found", ErrorCode.NOT_FOUND);
    }
    return doc;
  };

  create = async (
    companyUid: string,
    user: AuthUserEntity,
    dto: CreateDocumentRequest,
  ): Promise<DocumentResponse> => {
    const { edition } = await assertEditionAction(user, dto.editionUid, "EDIT");
    assertEditionEditable(edition);
    const uid = randomUUID();
    const storageUid = await storage.save("dtp-doc", companyUid, uid, Buffer.from("{}"), "json");
    try {
      const doc = await prisma.document.create({
        data: {
          uid,
          companyUid,
          editionUid: dto.editionUid,
          title: dto.title,
          storageUid,
          version: 1,
          createdUserUid: user.uid,
          updatedUserUid: user.uid,
        },
      });
      logger.log("Document created", { uid });
      return formatDocument(doc);
    } catch (error) {
      await storage.delete(storageUid);
      return throwPrismaAsHttpError(error);
    }
  };

  list = async (companyUid: string, user: AuthUserEntity, query: DocumentListQuery) => {
    const { page, limit, editionUid } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    let where: Prisma.DocumentWhereInput = { companyUid };
    if (editionUid !== undefined) {
      await assertEditionAction(user, editionUid, "VIEW");
      where = { companyUid, editionUid };
    } else if (!isAdmin(user)) {
      const editionUids = await listViewableEditionUids(companyUid, user);
      where = { companyUid, editionUid: { in: editionUids } };
    }

    const rows = effectiveLimit
      ? await prisma.document.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
        })
      : await prisma.document.findMany({ where, orderBy: { createdAt: "desc" } });
    const total = await prisma.document.count({ where });
    return { items: rows.map(formatDocument), total, page, limit: effectiveLimit };
  };

  getByUid = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<DocumentResponse> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    await assertEditionAction(user, doc.editionUid, "VIEW");
    return formatDocument(doc);
  };

  update = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: UpdateDocumentRequest,
  ): Promise<DocumentResponse> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const { edition } = await assertEditionAction(user, doc.editionUid, "EDIT");
    assertEditionEditable(edition);
    const updated = await prisma.document.update({
      where: { uid },
      data: {
        ...(dto.title !== undefined && { title: dto.title }),
        updatedUserUid: user.uid,
      },
    });
    return formatDocument(updated);
  };

  delete = async (companyUid: string, user: AuthUserEntity, uid: string): Promise<void> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const { edition } = await assertEditionAction(user, doc.editionUid, "EDIT");
    assertEditionEditable(edition);
    await prisma.document.delete({ where: { uid } });
    await storage.delete(doc.storageUid);
    logger.log("Document deleted", { uid });
  };

  getContent = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<DocumentContentResponse> => {
    const initial = await this.loadDocumentOwned(companyUid, uid);
    await assertEditionAction(user, initial.editionUid, "VIEW");
    return prisma.$transaction(async (tx) => {
      await acquireDocumentContentLock(tx, uid);
      const doc = await tx.document.findUnique({ where: { uid } });
      if (doc === null || doc.companyUid !== companyUid) {
        throw new HttpError(404, "Document not found", ErrorCode.NOT_FOUND);
      }
      const buffer = await storage.read(doc.storageUid);
      const data = JSON.parse(buffer.toString("utf-8")) as unknown;
      return { data, version: doc.version };
    });
  };

  putContent = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: ContentPutRequest,
  ): Promise<{ version: number }> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const edition = await loadEditionOwned(companyUid, doc.editionUid);
    await assertEditionAction(user, doc.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);

    const now = new Date();
    if (isLockValid(doc, now) && doc.lockUserUid !== user.uid) {
      throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
    }
    if (dto.baseVersion !== doc.version) {
      throw new HttpError(409, "Document version conflict", ErrorCode.VERSION_CONFLICT);
    }

    const refs = scanAssetPlacements(dto.data);
    const assetUids = [...new Set(refs.map((ref) => ref.assetUid))];
    const existingAssets = assetUids.length > 0
      ? await prisma.asset.findMany({
          where: { companyUid, uid: { in: assetUids } },
          select: { uid: true },
        })
      : [];
    const existingSet = new Set(existingAssets.map((asset) => asset.uid));
    for (const assetUid of assetUids) {
      if (!existingSet.has(assetUid)) {
        logger.warn("Skipping placement for unknown asset", { documentUid: uid, assetUid });
      }
    }
    const validRefs = refs.filter((ref) => existingSet.has(ref.assetUid));
    const newVersion = dto.baseVersion + 1;
    const validFrameIds = validRefs.map((ref) => ref.frameId);
    const stagedStorageUid = await storage.save(
      "dtp-doc",
      companyUid,
      randomUUID(),
      Buffer.from(JSON.stringify(dto.data)),
      "json",
    );
    try {
      await prisma.$transaction(async (tx) => {
        await acquireDocumentContentLock(tx, uid);
        const updated = await tx.document.updateMany({
          where: {
            uid,
            companyUid,
            version: dto.baseVersion,
            OR: [
              { isLock: false },
              { lockExpiresAt: { lte: now } },
              { lockUserUid: user.uid },
            ],
          },
          data: {
            storageUid: stagedStorageUid,
            version: { increment: 1 },
            updatedUserUid: user.uid,
          },
        });
        if (updated.count === 0) {
          const current = await tx.document.findUnique({
            where: { uid },
            select: { version: true, isLock: true, lockUserUid: true, lockExpiresAt: true },
          });
          if (
            current !== null &&
            isLockValid(current, new Date()) &&
            current.lockUserUid !== user.uid
          ) {
            throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
          }
          throw new HttpError(409, "Document version conflict", ErrorCode.VERSION_CONFLICT);
        }
        for (const ref of validRefs) {
          await tx.assetPlacement.upsert({
            where: { documentUid_frameId: { documentUid: uid, frameId: ref.frameId } },
            create: {
              companyUid,
              documentUid: uid,
              frameId: ref.frameId,
              assetUid: ref.assetUid,
              placedVersionNo: ref.placedVersionNo,
            },
            update: {
              assetUid: ref.assetUid,
              placedVersionNo: ref.placedVersionNo,
              companyUid,
            },
          });
        }
        await tx.assetPlacement.deleteMany({
          where: {
            documentUid: uid,
            ...(validFrameIds.length > 0 && { frameId: { notIn: validFrameIds } }),
          },
        });
      });
    } catch (error) {
      await storage.delete(stagedStorageUid);
      throw error;
    }
    // The new immutable content file is already referenced by the committed row.
    // Remove the previous file only after the pointer and placements commit.
    await storage.delete(doc.storageUid);

    return { version: newVersion };
  };

  lock = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<{ lockExpiresAt: string }> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    await assertEditionAction(user, doc.editionUid, "EDIT");
    const now = new Date();
    if (isLockValid(doc, now) && doc.lockUserUid !== user.uid) {
      throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
    }
    const lockExpiresAt = calcLockExpiresAt(now);
    const locked = await prisma.document.updateMany({
      where: {
        uid,
        companyUid,
        OR: [
          { isLock: false },
          { lockExpiresAt: null },
          { lockExpiresAt: { lte: now } },
          { lockUserUid: user.uid },
        ],
      },
      data: { isLock: true, lockUserUid: user.uid, lockExpiresAt, updatedUserUid: user.uid },
    });
    if (locked.count === 0) {
      throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
    }
    return { lockExpiresAt: lockExpiresAt.toISOString() };
  };

  heartbeat = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<{ lockExpiresAt: string }> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const now = new Date();
    if (!isLockValid(doc, now) || doc.lockUserUid !== user.uid) {
      throw new HttpError(409, "Document lock is not held by the caller", ErrorCode.DOCUMENT_LOCKED);
    }
    const lockExpiresAt = calcLockExpiresAt(now);
    const extended = await prisma.document.updateMany({
      where: { uid, companyUid, isLock: true, lockUserUid: user.uid, lockExpiresAt: { gt: now } },
      data: { lockExpiresAt },
    });
    if (extended.count === 0) {
      throw new HttpError(409, "Document lock is not held by the caller", ErrorCode.DOCUMENT_LOCKED);
    }
    return { lockExpiresAt: lockExpiresAt.toISOString() };
  };

  unlock = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    force: boolean,
  ): Promise<{ wasLocked: boolean; lockUserUid: string | null }> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const wasLocked = doc.isLock;
    const previousLockUserUid = doc.lockUserUid;
    if (force) {
      await assertEditionAction(user, doc.editionUid, "FORCE_UNLOCK");
    } else {
      const now = new Date();
      if (isLockValid(doc, now) && doc.lockUserUid !== user.uid) {
        throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
      }
    }
    const unlocked = await prisma.document.updateMany({
      where: {
        uid,
        companyUid,
        ...(force
          ? {}
          : {
              OR: [
                { isLock: false },
                { lockExpiresAt: null },
                { lockExpiresAt: { lte: new Date() } },
                { lockUserUid: user.uid },
              ],
            }),
      },
      data: { isLock: false, lockUserUid: null, lockExpiresAt: null },
    });
    if (unlocked.count === 0) {
      throw new HttpError(409, "Document is locked by another user", ErrorCode.DOCUMENT_LOCKED);
    }
    return { wasLocked, lockUserUid: previousLockUserUid };
  };

  exportPdf = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
    dto: CreateDocumentExportRequest,
  ): Promise<OutputJobCreatedResponse> => {
    const doc = await this.loadDocumentOwned(companyUid, uid);
    const edition = await loadEditionOwned(companyUid, doc.editionUid);
    const action = resolveExportAction(edition.status as EditionStatus);
    await assertEditionAction(user, doc.editionUid, action);
    if (dto.outputPresetUid !== undefined) {
      await assertOutputPresetOwnership(companyUid, dto.outputPresetUid);
    }
    try {
      const job = await prisma.outputJob.create({
        data: {
          companyUid,
          editionUid: doc.editionUid,
          targetType: "DOCUMENT",
          documentUid: doc.uid,
          outputPresetUid: dto.outputPresetUid ?? null,
          ...(dto.options !== undefined && {
            options: dto.options as Prisma.InputJsonValue,
          }),
          status: "QUEUED",
          createdUserUid: user.uid,
        },
      });
      logger.log("OutputJob queued", { jobUid: job.uid, documentUid: doc.uid });
      return { jobUid: job.uid, status: "QUEUED" };
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };
}
