import { randomUUID } from "node:crypto";
import { prisma, type Font } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertTitleOwnership } from "@/lib/scope-assertions";
import { storage } from "@/lib/storage";
import {
  DEFAULT_LIMIT,
  type CreateFontRequest,
  type FontListQuery,
  type FontResponse,
  type UpdateFontRequest,
} from "@publix/dtp-dto";
import { buildStoragePath, getExtension } from "@publix/dtp-storage";

const logger = createLogger("FontService");

export const formatFont = (font: Font): FontResponse => ({
  uid: font.uid,
  companyUid: font.companyUid,
  titleUid: font.titleUid,
  name: font.name,
  description: font.description,
  fileName: font.fileName,
  fileSize: font.fileSize,
  extension: font.extension,
  sort: font.sort,
  isUse: font.isUse,
  createdAt: font.createdAt.toISOString(),
  updatedAt: font.updatedAt.toISOString(),
});

export class FontService {
  getAll = async (
    companyUid: string,
    query: FontListQuery,
  ): Promise<{ items: FontResponse[]; total: number; page: number | undefined; limit: number | undefined }> => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;
    const where = {
      companyUid,
      ...(isUse !== undefined && { isUse }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };
    const rows = effectiveLimit
      ? await prisma.font.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: ((page ?? 1) - 1) * effectiveLimit,
          take: effectiveLimit,
        })
      : await prisma.font.findMany({ where, orderBy: { [sortBy]: sortOrder } });
    const total = await prisma.font.count({ where });
    return { items: rows.map(formatFont), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string): Promise<FontResponse> => {
    const font = await prisma.font.findUnique({ where: { uid } });
    if (!font || font.companyUid !== companyUid) {
      throw new HttpError(404, "Font not found", ErrorCode.NOT_FOUND);
    }
    return formatFont(font);
  };

  upload = async (
    companyUid: string,
    dto: CreateFontRequest,
    file: { buffer: Buffer; originalName: string } | undefined,
  ): Promise<FontResponse> => {
    if (!file) {
      throw new HttpError(400, "Font file is required", ErrorCode.VALIDATION_ERROR);
    }
    if (dto.titleUid !== undefined) {
      await assertTitleOwnership(companyUid, dto.titleUid);
    }
    const extension = getExtension(file.originalName);
    try {
      storage.validateExtension("dtp-font", extension);
    } catch {
      throw new HttpError(400, `Invalid font extension: ${extension}`, ErrorCode.VALIDATION_ERROR);
    }

    const uid = randomUUID();
    const relativePath = buildStoragePath("dtp-font", companyUid, uid, extension);
    await storage.save("dtp-font", companyUid, uid, file.buffer, extension);
    try {
      const font = await prisma.font.create({
        data: {
          uid,
          companyUid,
          titleUid: dto.titleUid ?? null,
          name: dto.name,
          description: dto.description ?? null,
          fileName: file.originalName,
          fileSize: file.buffer.length,
          extension,
          sort: dto.sort,
          isUse: dto.isUse,
        },
      });
      logger.log("Font uploaded", { uid, relativePath });
      return formatFont(font);
    } catch (error) {
      await storage.delete(relativePath).catch((err: unknown) => {
        logger.warn("Failed to clean up font file", { err, relativePath });
      });
      return throwPrismaAsHttpError(error, { name: "name", fileName: "fileName" });
    }
  };

  update = async (
    companyUid: string,
    uid: string,
    dto: UpdateFontRequest,
  ): Promise<FontResponse> => {
    await this.getByUid(companyUid, uid);
    try {
      const font = await prisma.font.update({
        where: { uid },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.fileName !== undefined && { fileName: dto.fileName }),
          ...(dto.sort !== undefined && { sort: dto.sort }),
          ...(dto.isUse !== undefined && { isUse: dto.isUse }),
        },
      });
      return formatFont(font);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    const existing = await this.getByUid(companyUid, uid);
    await prisma.font.delete({ where: { uid } });
    const relativePath = buildStoragePath("dtp-font", companyUid, uid, existing.extension);
    await storage.delete(relativePath).catch((err: unknown) => {
      logger.warn("Failed to delete font file", { err, relativePath });
    });
    logger.log("Font deleted", { uid });
  };
}
