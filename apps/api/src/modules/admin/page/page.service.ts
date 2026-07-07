import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreatePageRequest, UpdatePageRequest, PageListQuery } from "@paper-gen/dto";

const logger = createLogger("PageService");

export class PageService {
  getAll = async (mediaUid: string, query: PageListQuery) => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const skip = (page - 1) * limit;

    const where = {
      mediaUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const [items, total] = await Promise.all([
      prisma.pageInfo.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        skip,
        take: limit,
      }),
      prisma.pageInfo.count({ where }),
    ]);

    return { items, total };
  };

  getByUid = async (mediaUid: string, uid: string) => {
    const entity = await prisma.pageInfo.findUnique({ where: { uid } });
    if (!entity || entity.mediaUid !== mediaUid) {
      throw new HttpError(404, "Page not found", "NOT_FOUND");
    }
    return entity;
  };

  create = async (mediaUid: string, dto: CreatePageRequest) => {
    try {
      const entity = await prisma.pageInfo.create({
        data: { ...dto, mediaUid },
      });
      logger.log("Page created", { uid: entity.uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (mediaUid: string, uid: string, dto: UpdatePageRequest) => {
    await this.getByUid(mediaUid, uid);
    const data = {
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.pageInfo.update({
        where: { uid },
        data,
      });
      logger.log("Page updated", { uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (mediaUid: string, uid: string): Promise<void> => {
    await this.getByUid(mediaUid, uid);
    await prisma.pageInfo.delete({ where: { uid } });
    logger.log("Page deleted", { uid });
  };
}