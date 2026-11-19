import { prisma } from "@publix/cts-db";
import { createLogger } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership, assertStorageAvailable, withCompanyQuotaLock } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT, type CreateAdRequest, type UpdateAdRequest, type AdListQuery } from "@publix/cts-dto";
import { buildStorageDir } from "@publix/cts-storage";
import { storage } from "@/lib/storage";
import { renderMaskedPng, getImageMetaExtended, generateThumbnail } from "@publix/imaging";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { writeFile, unlink, readFile } from "node:fs/promises";

const logger = createLogger("AdService");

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

const AD_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  edition: { select: { name: true } },
  section: { select: { name: true } },
  adRegion: { select: { name: true } },
  createdUser: { select: { name: true } },
  updatedUser: { select: { name: true } },
} as const;

type AdWithRelations = {
  uid: string;
  version: number;
  media: { companyUid: string; name: string; company: { name: string } };
  edition: { name: string };
  section: { name: string };
  adRegion: { name: string };
  createdUser: { name: string } | null;
  updatedUser: { name: string } | null;
};

type FormattedAd = {
  uid: string;
  version: number;
  companyUid: string;
  companyName: string;
  mediaName: string;
  editionName: string;
  sectionName: string;
  adRegionName: string;
  createdUserName: string | null;
  updatedUserName: string | null;
  [k: string]: unknown;
};

const formatAd = (ad: AdWithRelations): FormattedAd => {
  const { media, edition, section, adRegion, createdUser, updatedUser, ...rest } = ad;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    editionName: edition.name,
    sectionName: section.name,
    adRegionName: adRegion.name,
    createdUserName: createdUser?.name ?? null,
    updatedUserName: updatedUser?.name ?? null,
  };
};

export class AdService {
  getAll = async (companyUid: string, query: AdListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, pubDate, isFixed, isLock, adRegionUid, editionUid, sectionUid, pageNumber, baseCode } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(pubDate !== undefined && { pubDate }),
      ...(isFixed !== undefined && { isFixed }),
      ...(isLock !== undefined && { isLock }),
      ...(adRegionUid !== undefined && { adRegionUid }),
      ...(editionUid !== undefined && { editionUid }),
      ...(sectionUid !== undefined && { sectionUid }),
      ...(pageNumber !== undefined && { page: pageNumber }),
      ...(baseCode !== undefined && { baseCode }),
      ...(search !== undefined && { title: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.ad.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: AD_INCLUDE,
        })
      : await prisma.ad.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          include: AD_INCLUDE,
        });

    const total = await prisma.ad.count({ where });

    return { items: items.map(formatAd), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const ad = await prisma.ad.findUnique({ where: { uid }, include: AD_INCLUDE });
    if (!ad || ad.media.companyUid !== companyUid) {
      throw new HttpError(404, "Ad not found", "NOT_FOUND");
    }
    return formatAd(ad as unknown as AdWithRelations);
  };

  create = async (
    companyUid: string,
    dto: CreateAdRequest,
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
      const ad = await withCompanyQuotaLock(companyUid, async (tx) => {
        await assertStorageAvailable(companyUid, file?.buffer.length ?? dto.fileSize ?? 0, tx);
        return tx.ad.create({
          data: {
            mediaUid: dto.mediaUid,
            pubDate: dto.pubDate,
            editionUid: dto.editionUid,
            sectionUid: dto.sectionUid,
            adRegionUid: dto.adRegionUid,
            page: dto.page,
            baseCode: dto.baseCode,
            height: metadata?.height ?? dto.height ?? 0,
            width: metadata?.width ?? dto.width ?? 0,
            resolution: metadata?.resolution ?? dto.resolution ?? 300,
            extension,
            fileSize: metadata?.fileSize ?? dto.fileSize ?? 0,
            colorType: metadata?.colorType ?? dto.colorType ?? "RGB",
            title: dto.title,
            ...(dto.description !== undefined && { description: dto.description }),
            isFixed: dto.isFixed,
            isLock: dto.isLock,
            ...(dto.orgId !== undefined && { orgId: dto.orgId }),
            version: 1,
            ...(userUid && { createdUserUid: userUid }),
          },
          include: AD_INCLUDE,
        });
      });

      if (file) {
        const ver = 1;
        const baseDir = buildStorageDir("ad", companyUid, { createdAt: ad.createdAt });

        const originalPath = `${baseDir}/${ad.uid}.${ver}.${extension}`;
        await storage.writeRaw(originalPath, file.buffer);
        logger.log("Ad original saved", { uid: ad.uid, path: originalPath });

        const tmpOriginal = join(tmpdir(), `${ad.uid}.${extension}`);
        const tmpWork = join(tmpdir(), `${ad.uid}.work.png`);
        await writeFile(tmpOriginal, file.buffer);
        await renderMaskedPng(tmpOriginal, tmpWork, { skipPathExtraction: true });
        const workBuffer = await readFile(tmpWork);
        const workPath = `${baseDir}/${ad.uid}.work.${ver}.png`;
        await storage.writeRaw(workPath, workBuffer);
        logger.log("Ad work PNG saved", { uid: ad.uid, path: workPath });

        const tmpThumb = join(tmpdir(), `${ad.uid}.thumb.png`);
        await generateThumbnail(tmpWork, tmpThumb);
        const thumbBuffer = await readFile(tmpThumb);
        const thumbPath = `${baseDir}/${ad.uid}.thumb.${ver}.png`;
        await storage.writeRaw(thumbPath, thumbBuffer);
        logger.log("Ad thumb PNG saved", { uid: ad.uid, path: thumbPath });

        await Promise.allSettled([
          unlink(tmpOriginal),
          unlink(tmpWork),
          unlink(tmpThumb),
        ]);
      }

      logger.log("Ad created", { uid: ad.uid });
      return formatAd(ad as unknown as AdWithRelations);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  lock = async (companyUid: string, uid: string, userUid: string) => {
    const ad = await prisma.ad.findUnique({
      where: { uid },
      select: { isLock: true, lockUserUid: true, updatedAt: true, media: { select: { companyUid: true } } },
    });
    if (!ad || ad.media.companyUid !== companyUid) {
      throw new HttpError(404, "Ad not found", "NOT_FOUND");
    }
    if (ad.isLock === true && ad.lockUserUid !== userUid) {
      throw new HttpError(409, "Ad is locked by another user", "AD_LOCKED");
    }
    if (ad.isLock === true && ad.lockUserUid === userUid) {
      const current = await prisma.ad.findUnique({ where: { uid }, include: AD_INCLUDE });
      return formatAd(current as unknown as AdWithRelations);
    }
    const updated = await prisma.ad.update({
      where: { uid },
      data: { isLock: true, lockUserUid: userUid, updatedAt: ad.updatedAt },
      include: AD_INCLUDE,
    });
    logger.log("Ad locked", { uid, userUid });
    return formatAd(updated as unknown as AdWithRelations);
  };

  unlock = async (companyUid: string, uid: string, userUid: string) => {
    const ad = await prisma.ad.findUnique({
      where: { uid },
      select: { isLock: true, lockUserUid: true, updatedAt: true, media: { select: { companyUid: true } } },
    });
    if (!ad || ad.media.companyUid !== companyUid) {
      throw new HttpError(404, "Ad not found", "NOT_FOUND");
    }
    if (ad.isLock === true && ad.lockUserUid !== userUid) {
      throw new HttpError(409, "Ad is locked by another user", "AD_LOCKED");
    }
    const updated = await prisma.ad.update({
      where: { uid },
      data: { isLock: false, lockUserUid: null, updatedAt: ad.updatedAt },
      include: AD_INCLUDE,
    });
    logger.log("Ad unlocked", { uid, userUid });
    return formatAd(updated as unknown as AdWithRelations);
  };

  update = async (companyUid: string, uid: string, dto: UpdateAdRequest, userUid: string) => {
    await this.getByUid(companyUid, uid);
    const lockState = await prisma.ad.findUnique({ where: { uid }, select: { isLock: true, lockUserUid: true } });
    if (lockState?.isLock === true && lockState.lockUserUid !== userUid) {
      throw new HttpError(409, "Ad is locked by another user", "AD_LOCKED");
    }
    const data: Record<string, unknown> = {
      ...(dto.mediaUid !== undefined && { mediaUid: dto.mediaUid }),
      ...(dto.pubDate !== undefined && { pubDate: dto.pubDate }),
      ...(dto.adRegionUid !== undefined && { adRegionUid: dto.adRegionUid }),
      ...(dto.editionUid !== undefined && { editionUid: dto.editionUid }),
      ...(dto.sectionUid !== undefined && { sectionUid: dto.sectionUid }),
      ...(dto.page !== undefined && { page: dto.page }),
      ...(dto.baseCode !== undefined && { baseCode: dto.baseCode }),
      ...(dto.height !== undefined && { height: dto.height }),
      ...(dto.width !== undefined && { width: dto.width }),
      ...(dto.resolution !== undefined && { resolution: dto.resolution }),
      ...(dto.extension !== undefined && { extension: dto.extension }),
      ...(dto.colorType !== undefined && { colorType: dto.colorType }),
      ...(dto.title !== undefined && { title: dto.title }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.isFixed !== undefined && { isFixed: dto.isFixed }),
      ...(dto.orgId !== undefined && { orgId: dto.orgId }),
      ...(userUid && { updatedUserUid: userUid }),
    };
    data.isLock = false;
    data.lockUserUid = null;
    try {
      const ad = await prisma.ad.update({
        where: { uid },
        data,
        include: AD_INCLUDE,
      });
      logger.log("Ad updated", { uid });
      return formatAd(ad as unknown as AdWithRelations);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    const existing = await prisma.ad.findUnique({
      where: { uid },
      include: { media: { select: { companyUid: true } } },
    });
    if (!existing || existing.media.companyUid !== companyUid) {
      throw new HttpError(404, "Ad not found", "NOT_FOUND");
    }

    const baseDir = buildStorageDir("ad", companyUid, { createdAt: existing.createdAt });
    const ver = existing.version;
    const ext = existing.extension;

    await Promise.allSettled([
      storage.delete(`${baseDir}/${uid}.${ver}.${ext}`),
      storage.delete(`${baseDir}/${uid}.work.${ver}.png`),
      storage.delete(`${baseDir}/${uid}.thumb.${ver}.png`),
    ]);

    await prisma.ad.delete({ where: { uid } });
    logger.log("Ad deleted", { uid });
  };
}
