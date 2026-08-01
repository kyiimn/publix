import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateFontInfoRequest, UpdateFontInfoRequest, FontInfoListQuery } from "@paper-gen/dto";
import { getExtension, buildStoragePath } from "@paper-gen/storage";
import { storage } from "@/lib/storage";

const logger = createLogger("FontInfoService");

const FONT_INFO_INCLUDE = { company: { select: { name: true } } } as const;

type FontInfoRow = {
  uid: string;
  companyUid: string;
  name: string;
  description: string | null;
  fileName: string;
  fileSize: number;
  extension: string;
  sort: number;
  isUse: boolean;
  createdAt: Date;
  updatedAt: Date;
  company: { name: string };
};

const formatFontInfo = (fontInfo: FontInfoRow) => {
  const { company, ...rest } = fontInfo;
  return { ...rest, companyName: company.name };
};

type FontInfoFormatted = ReturnType<typeof formatFontInfo>;

export class FontInfoService {
  getAll = async (companyUid: string, query: FontInfoListQuery) => {
    const { page, limit, sortBy, sortOrder, search, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      companyUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.fontInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: FONT_INFO_INCLUDE,
        })
      : await prisma.fontInfo.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: FONT_INFO_INCLUDE,
        });

    const total = await prisma.fontInfo.count({ where });

    return { items: items.map(formatFontInfo), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const fontInfo = await prisma.fontInfo.findUnique({ where: { uid }, include: FONT_INFO_INCLUDE });
    if (!fontInfo || fontInfo.companyUid !== companyUid) {
      throw new HttpError(404, "FontInfo not found", "NOT_FOUND");
    }
    return formatFontInfo(fontInfo);
  };

  getMeta = async (companyUid: string): Promise<{ updatedAt: Date }> => {
    const result = await prisma.fontInfo.aggregate({
      where: { companyUid },
      _max: { updatedAt: true },
    });
    return { updatedAt: result._max.updatedAt ?? new Date(0) };
  };

  /**
   * Create a font-info record and persist the font file to storage.
   *
   * @param companyUid - Company that owns the font
   * @param dto        - Metadata fields (name, description, sort, isUse)
   * @param file       - Uploaded font file (Buffer + original name), or undefined
   * @returns Created font-info with company name
   */
  create = async (
    companyUid: string,
    dto: CreateFontInfoRequest,
    file?: { buffer: Buffer; originalName: string },
  ): Promise<FontInfoFormatted> => {
    const rawFileName = file?.originalName ?? dto.fileName ?? "unknown";
    const fileName = rawFileName.replace(/\s+/g, "_");
    const fileSize = file ? file.buffer.length : (dto.fileSize ?? 0);
    const extension = getExtension(file?.originalName ?? fileName);

    storage.validateExtension("font", extension);

    try {
      const fontInfo = await prisma.fontInfo.create({
        data: {
          name: dto.name,
          description: dto.description ?? null,
          fileName,
          fileSize,
          extension,
          sort: dto.sort,
          isUse: dto.isUse ?? true,
          companyUid,
        },
        include: FONT_INFO_INCLUDE,
      });

      if (file) {
        const relativePath = await storage.save("font", companyUid, fontInfo.uid, file.buffer, extension);
        logger.log("Font file saved", { uid: fontInfo.uid, relativePath });
      }

      logger.log("FontInfo created", { uid: fontInfo.uid });
      return formatFontInfo(fontInfo);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", companyUid: "companyUid" });
    }
  };

  /**
   * Update a font-info record.
   *
   * Font files cannot be replaced after creation — this method only
   * updates metadata fields. `fileName` can be changed (display name)
   * but does not affect the stored file.
   *
   * @param companyUid - Company that owns the font
   * @param uid        - Font-info uid
   * @param dto        - Partial metadata fields
   * @returns Updated font-info with company name
   */
  update = async (
    companyUid: string,
    uid: string,
    dto: UpdateFontInfoRequest,
  ): Promise<FontInfoFormatted> => {
    await this.getByUid(companyUid, uid);

    const data: Record<string, unknown> = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.fileName !== undefined) data.fileName = dto.fileName.replace(/\s+/g, "_");
    if (dto.sort !== undefined) data.sort = dto.sort;
    if (dto.isUse !== undefined) data.isUse = dto.isUse;

    try {
      const fontInfo = await prisma.fontInfo.update({
        where: { uid },
        data,
        include: FONT_INFO_INCLUDE,
      });
      logger.log("FontInfo updated", { uid });
      return formatFontInfo(fontInfo);
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name", companyUid: "companyUid" });
    }
  };

  /**
   * Return the font file buffer and its MIME type for preview/download.
   *
   * @param companyUid - Company that owns the font
   * @param uid        - Font-info uid
   * @returns Object with buffer, mimeType, and fileName
   */
  getFile = async (
    companyUid: string,
    uid: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const fontInfo = await this.getByUid(companyUid, uid);
    const relativePath = buildStoragePath("font", companyUid, uid, fontInfo.extension);
    const buffer = await storage.read(relativePath);

    const mimeMap: Record<string, string> = {
      ttf: "font/ttf",
      otf: "font/otf",
    };
    const mimeType = mimeMap[fontInfo.extension.toLowerCase()] ?? "application/octet-stream";

    return { buffer, mimeType, fileName: fontInfo.fileName };
  };

  /**
   * Delete a font-info record and its associated font file from storage.
   *
   * @param companyUid - Company that owns the font
   * @param uid        - Font-info uid
   */
  delete = async (companyUid: string, uid: string): Promise<void> => {
    const existing = await this.getByUid(companyUid, uid);
    await storage.delete(buildStoragePath("font", companyUid, uid, existing.extension));
    await prisma.fontInfo.delete({ where: { uid } });
    logger.log("FontInfo deleted", { uid });
  };

}