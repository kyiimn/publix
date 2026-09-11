import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import { MEDIA_SCOPE_INCLUDE, formatMediaScoped } from "@/lib/media-scope";
import { DEFAULT_LIMIT } from "@paper-gen/dto";
import type { CreateSectionRequest, UpdateSectionRequest, SectionListQuery } from "@paper-gen/dto";

const logger = createLogger("SectionService");

export class SectionService {
  getAll = async (companyUid: string, query: SectionListQuery) => {
    const { page, limit, sortBy, sortOrder, search, mediaUid, isUse } = query;
    const effectiveLimit = page ? (limit ?? DEFAULT_LIMIT) : undefined;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      ...(search !== undefined && {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { code: { contains: search, mode: "insensitive" as const } },
        ],
      }),
      ...(isUse !== undefined && { isUse }),
    };

    const items = effectiveLimit
      ? await prisma.sectionInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          skip: (page! - 1) * effectiveLimit,
          take: effectiveLimit,
          include: MEDIA_SCOPE_INCLUDE,
        })
      : await prisma.sectionInfo.findMany({
          where,
          orderBy: [{ media: { name: sortOrder } }, { [sortBy]: sortOrder }],
          include: MEDIA_SCOPE_INCLUDE,
        });

    const total = await prisma.sectionInfo.count({ where });

    return { items: items.map(formatMediaScoped), total, page, limit: effectiveLimit };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.sectionInfo.findUnique({ where: { uid }, include: MEDIA_SCOPE_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "Section not found", "NOT_FOUND");
    }
    return formatMediaScoped(entity);
  };

  create = async (companyUid: string, dto: CreateSectionRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    try {
      const entity = await prisma.sectionInfo.create({
        data: { ...dto, mediaUid: dto.mediaUid },
        include: MEDIA_SCOPE_INCLUDE,
      });
      logger.log("Section created", { uid: entity.uid });
      return formatMediaScoped(entity);
    } catch (error) {
      throwPrismaAsHttpError(error, { code: "code" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateSectionRequest) => {
    await this.getByUid(companyUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.sectionInfo.update({
        where: { uid },
        data,
        include: MEDIA_SCOPE_INCLUDE,
      });
      logger.log("Section updated", { uid });
      return formatMediaScoped(entity);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.sectionInfo.delete({ where: { uid } });
    logger.log("Section deleted", { uid });
  };
}