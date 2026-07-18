import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateImageRequest, UpdateImageRequest, ImageListQuery } from "@paper-gen/dto";
import { storage } from "@/modules/storage";

const logger = createLogger("ImageService");

const IMAGE_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  edition: { select: { name: true } },
  section: { select: { name: true } },
  region: { select: { name: true } },
  createdUser: { select: { name: true } },
  updatedUser: { select: { name: true } },
} as const;

type ImageWithRelations = {
  media: { companyUid: string; name: string; company: { name: string } };
  edition: { name: string };
  section: { name: string };
  region: { name: string } | null;
  createdUser: { name: string } | null;
  updatedUser: { name: string } | null;
  [k: string]: unknown;
};

const formatImage = (image: ImageWithRelations) => {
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
    try {
      const image = await prisma.image.create({
        data: {
          mediaUid: dto.mediaUid,
          pubDate: dto.pubDate,
          editionUid: dto.editionUid,
          sectionUid: dto.sectionUid,
          page: dto.page,
          baseCode: dto.baseCode,
          height: dto.height,
          width: dto.width,
          resolution: dto.resolution,
          extension: dto.extension,
          fileSize: dto.fileSize,
          colorType: dto.colorType,
          imageType: dto.imageType,
          title: dto.title,
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.regionUid !== undefined && { regionUid: dto.regionUid }),
          isFixed: dto.isFixed,
          isLock: dto.isLock,
          ...(dto.orgId !== undefined && { orgId: dto.orgId }),
          version: dto.version,
          ...(userUid && { createdUserUid: userUid }),
        },
        include: IMAGE_INCLUDE,
      });

      if (file) {
        const relativePath = await storage.save("image", companyUid, image.uid, file.buffer, dto.extension);
        logger.log("Image file saved", { uid: image.uid, relativePath });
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
      select: { isLock: true, lockUserUid: true, media: { select: { companyUid: true } } },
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
      data: { isLock: true, lockUserUid: userUid },
      include: IMAGE_INCLUDE,
    });
    return formatImage(updated as unknown as ImageWithRelations);
  };

  unlock = async (companyUid: string, uid: string, userUid: string) => {
    const image = await prisma.image.findUnique({
      where: { uid },
      select: { isLock: true, lockUserUid: true, media: { select: { companyUid: true } } },
    });
    if (!image || image.media.companyUid !== companyUid) {
      throw new HttpError(404, "Image not found", "NOT_FOUND");
    }
    if (image.isLock === true && image.lockUserUid !== userUid) {
      throw new HttpError(409, "Image is locked by another user", "IMAGE_LOCKED");
    }
    const updated = await prisma.image.update({
      where: { uid },
      data: { isLock: false, lockUserUid: null },
      include: IMAGE_INCLUDE,
    });
    return formatImage(updated as unknown as ImageWithRelations);
  };

  update = async (companyUid: string, uid: string, dto: UpdateImageRequest, userUid: string) => {
    await this.getByUid(companyUid, uid);
    const lockState = await prisma.image.findUnique({
      where: { uid },
      select: { isLock: true, lockUserUid: true },
    });
    if (lockState?.isLock === true && lockState.lockUserUid !== userUid) {
      throw new HttpError(409, "Image is locked by another user", "IMAGE_LOCKED");
    }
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
      ...(dto.fileSize !== undefined && { fileSize: dto.fileSize }),
      ...(dto.colorType !== undefined && { colorType: dto.colorType }),
      ...(dto.imageType !== undefined && { imageType: dto.imageType }),
      ...(dto.title !== undefined && { title: dto.title }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.isFixed !== undefined && { isFixed: dto.isFixed }),
      ...(dto.orgId !== undefined && { orgId: dto.orgId }),
      ...(userUid && { updatedUserUid: userUid }),
    };
    data.isLock = false;
    data.lockUserUid = null;
    data.version = { increment: 1 };
    try {
      const image = await prisma.image.update({
        where: { uid },
        data,
        include: IMAGE_INCLUDE,
      });
      logger.log("Image updated", { uid });
      return formatImage(image as unknown as ImageWithRelations);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.image.delete({ where: { uid } });
    logger.log("Image deleted", { uid });
  };
}