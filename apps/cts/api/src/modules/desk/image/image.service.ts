import { prisma } from "@publix/cts-db";
import { createLogger } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership, assertStorageAvailable, withCompanyQuotaLock } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT, type CreateImageRequest, type UpdateImageRequest, type ImageListQuery } from "@publix/cts-dto";
import { buildStorageDir } from "@publix/cts-storage";
import { storage } from "@/lib/storage";
import { renderMaskedPng, getImageMetaExtended, generateThumbnail } from "@publix/imaging";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { writeFile, unlink, readFile } from "node:fs/promises";

const logger = createLogger("ImageService");

type ImageMetadata = {
  width: number;
  height: number;
  resolution: number;
  colorType: "CMYK" | "GRAY" | "RGB";
  fileSize: number;
  extension: string;
};

const extractImageMetadata = async (
  filePath: string,
  fileSize: number,
  extension: string,
): Promise<ImageMetadata> => {
  const meta = await getImageMetaExtended(filePath);
  return {
    width: meta.width,
    height: meta.height,
    resolution: meta.dpi,
    colorType: meta.colorType,
    fileSize,
    extension,
  };
};

/**
 * Renders work PNG and thumbnail from an original image buffer and writes them to storage.
 *
 * @param companyUid  - Company scope for the storage path.
 * @param image       - DB row carrying uid, version, extension, createdAt.
 * @param buffer      - Original image file bytes.
 * @param skipPathExtraction - When true, renderMaskedPng skips clip-path extraction.
 * @throws {Error} If rendering or storage write fails.
 */
const writeWorkAndThumb = async (
  companyUid: string,
  image: { uid: string; version: number; extension: string; createdAt: Date },
  buffer: Buffer,
  skipPathExtraction: boolean,
): Promise<void> => {
  const baseDir = buildStorageDir("image", companyUid, { createdAt: image.createdAt });
  const ver = image.version;
  const workPath = `${baseDir}/${image.uid}.work.${ver}.png`;
  const thumbPath = `${baseDir}/${image.uid}.thumb.${ver}.png`;

  const tmpOriginal = join(tmpdir(), `${image.uid}.${image.extension}`);
  const tmpWork = join(tmpdir(), `${image.uid}.work.png`);
  const tmpThumb = join(tmpdir(), `${image.uid}.thumb.png`);

  try {
    await writeFile(tmpOriginal, buffer);
    await renderMaskedPng(tmpOriginal, tmpWork, { skipPathExtraction });

    const workBuffer = await readFile(tmpWork);
    await storage.writeRaw(workPath, workBuffer);

    await generateThumbnail(tmpWork, tmpThumb);
    const thumbBuffer = await readFile(tmpThumb);
    await storage.writeRaw(thumbPath, thumbBuffer);
  } finally {
    await Promise.allSettled([
      unlink(tmpOriginal),
      unlink(tmpWork),
      unlink(tmpThumb),
    ]);
  }
};

const IMAGE_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  edition: { select: { name: true } },
  section: { select: { name: true } },
  region: { select: { name: true } },
  createdUser: { select: { name: true } },
  updatedUser: { select: { name: true } },
} as const;

type ImageWithRelations = {
  uid: string;
  version: number;
  media: { companyUid: string; name: string; company: { name: string } };
  edition: { name: string };
  section: { name: string };
  region: { name: string } | null;
  createdUser: { name: string } | null;
  updatedUser: { name: string } | null;
};

type FormattedImage = {
  uid: string;
  version: number;
  companyUid: string;
  companyName: string;
  mediaName: string;
  editionName: string;
  sectionName: string;
  regionName: string | null;
  createdUserName: string | null;
  updatedUserName: string | null;
  [k: string]: unknown;
};

const formatImage = (image: ImageWithRelations): FormattedImage => {
  const { media, edition, section, region, createdUser, updatedUser, ...rest } = image;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    editionName: edition.name,
    sectionName: section.name,
    regionName: region?.name ?? null,
    createdUserName: createdUser?.name ?? null,
    updatedUserName: updatedUser?.name ?? null,
  };
};

export class ImageService {
  getAll = async (companyUid: string, query: ImageListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, pubDate, editionUid, sectionUid, regionUid, pageNumber, isLock, isFixed, imageType, baseCode } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(pubDate !== undefined && { pubDate }),
      ...(editionUid !== undefined && { editionUid }),
      ...(sectionUid !== undefined && { sectionUid }),
      ...(regionUid !== undefined && { regionUid }),
      ...(pageNumber !== undefined && { page: pageNumber }),
      ...(isLock !== undefined && { isLock }),
      ...(isFixed !== undefined && { isFixed }),
      ...(imageType !== undefined && { imageType }),
      ...(baseCode !== undefined && { baseCode }),
      ...(search !== undefined && { title: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.image.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: IMAGE_INCLUDE,
        })
      : await prisma.image.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: IMAGE_INCLUDE,
        });

    const total = await prisma.image.count({ where });

    return { items: items.map(formatImage), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const image = await prisma.image.findUnique({ where: { uid }, include: IMAGE_INCLUDE });
    if (!image || image.media.companyUid !== companyUid) {
      throw new HttpError(404, "Image not found", "NOT_FOUND");
    }
    return formatImage(image as unknown as ImageWithRelations);
  };

  create = async (
    companyUid: string,
    dto: CreateImageRequest,
    file?: { buffer: Buffer; originalName: string },
    userUid?: string,
  ) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);

    let metadata: ImageMetadata | null = null;

    if (file) {
      const ext = file.originalName.split(".").pop()?.toLowerCase() ?? "";
      const tmpFile = join(tmpdir(), `${Date.now()}.${ext}`);
      await writeFile(tmpFile, file.buffer);
      try {
        metadata = await extractImageMetadata(tmpFile, file.buffer.length, ext);
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    }

    const extension = metadata?.extension ?? dto.extension ?? "";

    try {
      const image = await withCompanyQuotaLock(companyUid, async (tx) => {
        await assertStorageAvailable(companyUid, file?.buffer.length ?? dto.fileSize ?? 0, tx);
        return tx.image.create({
          data: {
            mediaUid: dto.mediaUid,
            pubDate: dto.pubDate,
            editionUid: dto.editionUid,
            sectionUid: dto.sectionUid,
            page: dto.page,
            baseCode: dto.baseCode,
            height: metadata?.height ?? dto.height ?? 0,
            width: metadata?.width ?? dto.width ?? 0,
            resolution: metadata?.resolution ?? dto.resolution ?? 300,
            extension,
            fileSize: metadata?.fileSize ?? dto.fileSize ?? 0,
            colorType: metadata?.colorType ?? dto.colorType ?? "RGB",
            imageType: dto.imageType,
            title: dto.title,
            ...(dto.description !== undefined && { description: dto.description }),
            ...(dto.regionUid !== undefined && { regionUid: dto.regionUid }),
            isFixed: dto.isFixed,
            skipPathExtraction: dto.skipPathExtraction,
            isLock: dto.isLock,
            ...(dto.orgId !== undefined && { orgId: dto.orgId }),
            version: 1,
            ...(userUid && { createdUserUid: userUid }),
          },
          include: IMAGE_INCLUDE,
        });
      });

      if (file) {
        const ver = 1;
        const baseDir = buildStorageDir("image", companyUid, { createdAt: image.createdAt });

        const originalPath = `${baseDir}/${image.uid}.${ver}.${extension}`;
        await storage.writeRaw(originalPath, file.buffer);
        logger.log("Image original saved", { uid: image.uid, path: originalPath });

        await writeWorkAndThumb(
          companyUid,
          { uid: image.uid, version: ver, extension, createdAt: image.createdAt },
          file.buffer,
          dto.skipPathExtraction,
        );
        logger.log("Image work/thumb PNG saved", { uid: image.uid });
      }

      logger.log("Image created", { uid: image.uid });
      return formatImage(image as unknown as ImageWithRelations);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  lock = async (companyUid: string, uid: string, userUid: string) => {
    const image = await prisma.image.findUnique({
      where: { uid },
      select: { isLock: true, lockUserUid: true, updatedAt: true, media: { select: { companyUid: true } } },
    });
    if (!image || image.media.companyUid !== companyUid) {
      throw new HttpError(404, "Image not found", "NOT_FOUND");
    }
    if (image.isLock === true && image.lockUserUid !== userUid) {
      throw new HttpError(409, "Image is locked by another user", "IMAGE_LOCKED");
    }
    if (image.isLock === true && image.lockUserUid === userUid) {
      const current = await prisma.image.findUnique({ where: { uid }, include: IMAGE_INCLUDE });
      return formatImage(current as unknown as ImageWithRelations);
    }
    const updated = await prisma.image.update({
      where: { uid },
      data: { isLock: true, lockUserUid: userUid, updatedAt: image.updatedAt },
      include: IMAGE_INCLUDE,
    });
    return formatImage(updated as unknown as ImageWithRelations);
  };

  unlock = async (companyUid: string, uid: string, userUid: string) => {
    const image = await prisma.image.findUnique({
      where: { uid },
      select: { isLock: true, lockUserUid: true, updatedAt: true, media: { select: { companyUid: true } } },
    });
    if (!image || image.media.companyUid !== companyUid) {
      throw new HttpError(404, "Image not found", "NOT_FOUND");
    }
    if (image.isLock === true && image.lockUserUid !== userUid) {
      throw new HttpError(409, "Image is locked by another user", "IMAGE_LOCKED");
    }
    const updated = await prisma.image.update({
      where: { uid },
      data: { isLock: false, lockUserUid: null, updatedAt: image.updatedAt },
      include: IMAGE_INCLUDE,
    });
    return formatImage(updated as unknown as ImageWithRelations);
  };

  update = async (companyUid: string, uid: string, dto: UpdateImageRequest, userUid: string) => {
    await this.getByUid(companyUid, uid);
    const lockState = await prisma.image.findUnique({
      where: { uid },
      select: { isLock: true, lockUserUid: true, skipPathExtraction: true },
    });
    if (lockState?.isLock === true && lockState.lockUserUid !== userUid) {
      throw new HttpError(409, "Image is locked by another user", "IMAGE_LOCKED");
    }
    const previousSkipPathExtraction = lockState?.skipPathExtraction ?? false;
    const data: Record<string, unknown> = {
      ...(dto.mediaUid !== undefined && { mediaUid: dto.mediaUid }),
      ...(dto.pubDate !== undefined && { pubDate: dto.pubDate }),
      ...(dto.editionUid !== undefined && { editionUid: dto.editionUid }),
      ...(dto.sectionUid !== undefined && { sectionUid: dto.sectionUid }),
      ...(dto.regionUid !== undefined && { regionUid: dto.regionUid }),
      ...(dto.page !== undefined && { page: dto.page }),
      ...(dto.baseCode !== undefined && { baseCode: dto.baseCode }),
      ...(dto.height !== undefined && { height: dto.height }),
      ...(dto.width !== undefined && { width: dto.width }),
      ...(dto.resolution !== undefined && { resolution: dto.resolution }),
      ...(dto.extension !== undefined && { extension: dto.extension }),
      ...(dto.colorType !== undefined && { colorType: dto.colorType }),
      ...(dto.imageType !== undefined && { imageType: dto.imageType }),
      ...(dto.title !== undefined && { title: dto.title }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.isFixed !== undefined && { isFixed: dto.isFixed }),
      ...(dto.skipPathExtraction !== undefined && { skipPathExtraction: dto.skipPathExtraction }),
      ...(dto.orgId !== undefined && { orgId: dto.orgId }),
      ...(userUid && { updatedUserUid: userUid }),
    };
    data.isLock = false;
    data.lockUserUid = null;
    try {
      const image = await prisma.image.update({
        where: { uid },
        data,
        include: IMAGE_INCLUDE,
      });

      if (dto.skipPathExtraction !== undefined && dto.skipPathExtraction !== previousSkipPathExtraction) {
        await this.regenerateWorkAndThumb(companyUid, uid, dto.skipPathExtraction);
      }

      logger.log("Image updated", { uid });
      return formatImage(image as unknown as ImageWithRelations);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  /**
   * Regenerates work PNG and thumbnail from the stored original image
   * with the new skipPathExtraction flag value.
   *
   * @param companyUid - Company scope for the storage path.
   * @param uid - Image UID.
   * @param skipPathExtraction - New flag value to apply when re-rendering.
   * @throws {HttpError} 404 if the image record is not found or out of scope.
   * @throws {HttpError} 500 if the original file is missing from storage.
   */
  regenerateWorkAndThumb = async (companyUid: string, uid: string, skipPathExtraction: boolean): Promise<void> => {
    const image = await prisma.image.findUnique({
      where: { uid },
      select: { version: true, extension: true, createdAt: true, media: { select: { companyUid: true } } },
    });
    if (!image || image.media.companyUid !== companyUid) {
      throw new HttpError(404, "Image not found", "NOT_FOUND");
    }

    const baseDir = buildStorageDir("image", companyUid, { createdAt: image.createdAt });
    const originalPath = `${baseDir}/${uid}.${image.version}.${image.extension}`;
    const buffer = await storage.read(originalPath);

    await writeWorkAndThumb(companyUid, { uid, ...image }, buffer, skipPathExtraction);
    logger.log("Image work/thumb regenerated", { uid, skipPathExtraction });
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    const existing = await prisma.image.findUnique({
      where: { uid },
      include: { media: { select: { companyUid: true } } },
    });
    if (!existing || existing.media.companyUid !== companyUid) {
      throw new HttpError(404, "Image not found", "NOT_FOUND");
    }

    const baseDir = buildStorageDir("image", companyUid, { createdAt: existing.createdAt });
    const ver = existing.version;
    const ext = existing.extension;

    await Promise.allSettled([
      storage.delete(`${baseDir}/${uid}.${ver}.${ext}`),
      storage.delete(`${baseDir}/${uid}.work.${ver}.png`),
      storage.delete(`${baseDir}/${uid}.thumb.${ver}.png`),
    ]);

    await prisma.image.delete({ where: { uid } });
    logger.log("Image deleted", { uid });
  };
}