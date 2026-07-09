import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateFontInfoRequest, UpdateFontInfoRequest, FontInfoListQuery } from "@paper-gen/dto";
import { storage, getExtension } from "@/lib/storage";

const logger = createLogger("FontInfoService");

const FONT_INFO_INCLUDE = { company: { select: { name: true } } } as const;

type FontInfoRow = {
  uid: string;
  companyUid: string;
  name: string;
  description: string | null;
  fileName: string;
  fileSize: number;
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
    // Determine file metadata — uploaded file takes precedence over DTO fields
    const fileName = file?.originalName ?? dto.fileName ?? "unknown";
    const fileSize = file ? file.buffer.length : (dto.fileSize ?? 0);
    const extension = getExtension(file?.originalName ?? fileName);

    // Validate extension via storage (throws HttpError 400 on invalid)
    storage.validateExtension("font", extension);

    // Create DB record first (generates the uid)
    try {
      const fontInfo = await prisma.fontInfo.create({
        data: {
          name: dto.name,
          description: dto.description ?? null,
          fileName,
          fileSize,
          sort: dto.sort,
          isUse: dto.isUse ?? true,
          companyUid,
        },
        include: FONT_INFO_INCLUDE,
      });

      // Persist file to storage (after uid is known)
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
   * Update a font-info record and optionally replace the font file.
   *
   * @param companyUid - Company that owns the font
   * @param uid        - Font-info uid
   * @param dto        - Partial metadata fields
   * @param file       - New font file to replace the old one, or undefined
   * @returns Updated font-info with company name
   */
  update = async (
    companyUid: string,
    uid: string,
    dto: UpdateFontInfoRequest,
    file?: { buffer: Buffer; originalName: string },
  ): Promise<FontInfoFormatted> => {
    const existing = await this.getByUid(companyUid, uid);

    if (file) {
      const extension = getExtension(file.originalName);
      storage.validateExtension("font", extension);

      const oldExtension = getExtension(existing.fileName);
      if (oldExtension) {
        await storage.delete(`font/${companyUid}/${uid}.${oldExtension}`);
      }

      await storage.save("font", companyUid, uid, file.buffer, extension);
    }

    const data: Record<string, unknown> = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.sort !== undefined) data.sort = dto.sort;
    if (dto.isUse !== undefined) data.isUse = dto.isUse;
    if (file) {
      data.fileName = file.originalName;
      data.fileSize = file.buffer.length;
    } else {
      if (dto.fileName !== undefined) data.fileName = dto.fileName;
      if (dto.fileSize !== undefined) data.fileSize = dto.fileSize;
    }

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
   * Delete a font-info record and its associated font file from storage.
   *
   * @param companyUid - Company that owns the font
   * @param uid        - Font-info uid
   */
  delete = async (companyUid: string, uid: string): Promise<void> => {
    const existing = await this.getByUid(companyUid, uid);

    const extension = getExtension(existing.fileName);
    if (extension) {
      await storage.delete(`font/${companyUid}/${uid}.${extension}`);
    }

    await prisma.fontInfo.delete({ where: { uid } });
    logger.log("FontInfo deleted", { uid });
  };

  /**
   * Get the absolute filesystem path for a font file.
   *
   * @param companyUid - Company that owns the font
   * @param uid        - Font-info uid
   * @returns Absolute path to the font file on disk
   */
  getFilePath = async (companyUid: string, uid: string): Promise<string> => {
    const fontInfo = await this.getByUid(companyUid, uid);
    const extension = getExtension(fontInfo.fileName);
    const relativePath = `font/${companyUid}/${uid}.${extension}`;
    return storage.getPath(relativePath);
  };
}