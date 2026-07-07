import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateSectionRequest, UpdateSectionRequest, SectionListQuery } from "@paper-gen/dto";

const logger = createLogger("SectionService");

export class SectionService {
  getAll = async (mediaUid: string, query: SectionListQuery) => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const skip = (page - 1) * limit;

    const where = {
      mediaUid,
      ...(search !== undefined && {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { code: { contains: search, mode: "insensitive" as const } },
        ],
      }),
    };

    const [items, total] = await Promise.all([
      prisma.sectionInfo.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        skip,
        take: limit,
      }),
      prisma.sectionInfo.count({ where }),
    ]);

    return { items, total };
  };

  getByUid = async (mediaUid: string, uid: string) => {
    const entity = await prisma.sectionInfo.findUnique({ where: { uid } });
    if (!entity || entity.mediaUid !== mediaUid) {
      throw new HttpError(404, "Section not found", "NOT_FOUND");
    }
    return entity;
  };

  create = async (mediaUid: string, dto: CreateSectionRequest) => {
    try {
      const entity = await prisma.sectionInfo.create({
        data: { ...dto, mediaUid },
      });
      logger.log("Section created", { uid: entity.uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error, { code: "code" });
    }
  };

  update = async (mediaUid: string, uid: string, dto: UpdateSectionRequest) => {
    await this.getByUid(mediaUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.sectionInfo.update({
        where: { uid },
        data,
      });
      logger.log("Section updated", { uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (mediaUid: string, uid: string): Promise<void> => {
    await this.getByUid(mediaUid, uid);
    await prisma.sectionInfo.delete({ where: { uid } });
    logger.log("Section deleted", { uid });
  };
}