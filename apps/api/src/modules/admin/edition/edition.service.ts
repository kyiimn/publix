import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateEditionRequest, UpdateEditionRequest, EditionListQuery } from "@paper-gen/dto";

const logger = createLogger("EditionService");

const EDITION_INCLUDE = { media: { select: { companyUid: true, name: true, company: { select: { name: true } } } } } as const;

const formatEdition = (edition: { media: { companyUid: string; name: string; company: { name: string } }; [k: string]: unknown }) => {
  const { media, ...rest } = edition;
  return { ...rest, companyUid: media.companyUid, companyName: media.company.name, mediaName: media.name };
};

export class EditionService {
  getAll = async (companyUid: string, query: EditionListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.editionInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: EDITION_INCLUDE,
        })
      : await prisma.editionInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: EDITION_INCLUDE,
        });

    const total = await prisma.editionInfo.count({ where });

    return { items: items.map(formatEdition), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.editionInfo.findUnique({ where: { uid }, include: EDITION_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "Edition not found", "NOT_FOUND");
    }
    return formatEdition(entity);
  };

  create = async (companyUid: string, dto: CreateEditionRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.editionInfo.create({
        data: { ...dto, mediaUid: dto.mediaUid },
        include: EDITION_INCLUDE,
      });
      logger.log("Edition created", { uid: entity.uid });
      return formatEdition(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { id: "id" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateEditionRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.editionInfo.update({
        where: { uid },
        data,
        include: EDITION_INCLUDE,
      });
      logger.log("Edition updated", { uid });
      return formatEdition(entity);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.editionInfo.delete({ where: { uid } });
    logger.log("Edition deleted", { uid });
  };
}