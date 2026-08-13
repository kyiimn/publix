import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import { buildStoragePath } from "@paper-gen/storage";
import { storage } from "@/lib/storage";
import type { CreatePageHeaderRequest, UpdatePageHeaderRequest, PageHeaderListQuery, CopyPageHeaderRequest } from "@paper-gen/dto";

const logger = createLogger("PageHeaderService");

const PAGE_HEADER_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  pageStruct: { select: { name: true } },
} as const;

/**
 * Formats a Prisma PageHeader entity (with media and pageStruct relations included)
 * into a flat response shape, flattening company/media/pageStruct fields to the top level.
 *
 * @param pageHeader - Prisma entity with `media` and `pageStruct` relations included
 * @returns Flattened response object with companyUid, companyName, mediaName, pageStructName
 */
const formatPageHeader = (
  pageHeader: {
    media: { companyUid: string; name: string; company: { name: string } };
    pageStruct: { name: string } | null;
    [k: string]: unknown;
  },
) => {
  const { media, pageStruct, ...rest } = pageHeader;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    pageStructName: pageStruct?.name ?? null,
  };
};

export class PageHeaderService {
  getAll = async (companyUid: string, query: PageHeaderListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, pageStructUid } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(pageStructUid !== undefined && { pageStructUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const items = effectiveLimit
      ? await prisma.pageHeader.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: PAGE_HEADER_INCLUDE,
        })
      : await prisma.pageHeader.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: PAGE_HEADER_INCLUDE,
        });

    const total = await prisma.pageHeader.count({ where });

    return { items: items.map(formatPageHeader), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.pageHeader.findUnique({ where: { uid }, include: PAGE_HEADER_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageHeader not found", "NOT_FOUND");
    }
    return formatPageHeader(entity);
  };

  create = async (companyUid: string, dto: CreatePageHeaderRequest, userUid: string) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.pageHeader.create({
        data: {
          mediaUid: dto.mediaUid,
          pageStructUid: dto.pageStructUid,
          name: dto.name,
          ...(dto.description !== undefined && { description: dto.description }),
          height: dto.height,
          createdUserUid: userUid,
        },
        include: PAGE_HEADER_INCLUDE,
      });

      const jsonBuffer = Buffer.from(JSON.stringify(dto.documentData), "utf-8");
      const relativePath = await storage.save("header", companyUid, entity.uid, jsonBuffer, "json");
      logger.log("PageHeader file saved", { uid: entity.uid, relativePath });

      logger.log("PageHeader created", { uid: entity.uid });
      return formatPageHeader(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdatePageHeaderRequest, userUid: string) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.pageStructUid !== undefined && { pageStructUid: dto.pageStructUid }),
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.height !== undefined && { height: dto.height }),
      updatedUserUid: userUid,
    };
    try {
      const entity = await prisma.pageHeader.update({
        where: { uid },
        data,
        include: PAGE_HEADER_INCLUDE,
      });

      if (dto.documentData !== undefined) {
        const jsonBuffer = Buffer.from(JSON.stringify(dto.documentData), "utf-8");
        const relativePath = await storage.save("header", companyUid, uid, jsonBuffer, "json");
        logger.log("PageHeader file updated", { uid, relativePath });
      }

      logger.log("PageHeader updated", { uid });
      return formatPageHeader(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    try {
      await storage.delete(buildStoragePath("header", companyUid, uid, "json"));
    } catch (error) {
      logger.warn("Failed to delete header file", { uid, error });
    }
    await prisma.pageHeader.delete({ where: { uid } });
    logger.log("PageHeader deleted", { uid });
  };

  copy = async (companyUid: string, sourceUid: string, dto: CopyPageHeaderRequest, userUid: string) => {
    const source = await prisma.pageHeader.findUnique({ where: { uid: sourceUid }, include: PAGE_HEADER_INCLUDE });
    if (!source || source.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageHeader not found", "NOT_FOUND");
    }

    const name = dto.name ?? `${source.name} (사본)`;
    const description = dto.description !== undefined ? dto.description : source.description;

    try {
      const entity = await prisma.pageHeader.create({
        data: {
          mediaUid: source.mediaUid,
          pageStructUid: source.pageStructUid,
          name,
          ...(description !== null ? { description } : {}),
          height: source.height,
          createdUserUid: userUid,
        },
        include: PAGE_HEADER_INCLUDE,
      });

      const sourcePath = buildStoragePath("header", companyUid, sourceUid, "json");
      const sourceBuffer = await storage.read(sourcePath);
      const jsonBuffer = sourceBuffer;
      const relativePath = await storage.save("header", companyUid, entity.uid, jsonBuffer, "json");
      logger.log("PageHeader copied file", { sourceUid, newUid: entity.uid, relativePath });

      logger.log("PageHeader copied", { sourceUid, newUid: entity.uid });
      return formatPageHeader(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error, { name: "name" });
    }
  };
}