import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreatePageStructRequest, UpdatePageStructRequest, PageStructListQuery } from "@paper-gen/dto";

const logger = createLogger("PageStructService");

export class PageStructService {
  getAll = async (mediaUid: string, query: PageStructListQuery) => {
    const { page, limit, sortBy, sortOrder, search } = query;
    const skip = (page - 1) * limit;

    const where = {
      mediaUid,
      ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
    };

    const [items, total] = await Promise.all([
      prisma.pageStructInfo.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        skip,
        take: limit,
      }),
      prisma.pageStructInfo.count({ where }),
    ]);

    return { items, total };
  };

  getByUid = async (mediaUid: string, uid: string) => {
    const entity = await prisma.pageStructInfo.findUnique({ where: { uid } });
    if (!entity || entity.mediaUid !== mediaUid) {
      throw new HttpError(404, "PageStruct not found", "NOT_FOUND");
    }
    return entity;
  };

  create = async (mediaUid: string, dto: CreatePageStructRequest) => {
    try {
      const entity = await prisma.pageStructInfo.create({
        data: { ...dto, mediaUid },
      });
      logger.log("PageStruct created", { uid: entity.uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error, { name: "name" });
    }
  };

  update = async (mediaUid: string, uid: string, dto: UpdatePageStructRequest) => {
    await this.getByUid(mediaUid, uid);
    const data = {
      ...(dto.paddingTop !== undefined && { paddingTop: dto.paddingTop }),
      ...(dto.paddingBottom !== undefined && { paddingBottom: dto.paddingBottom }),
      ...(dto.paddingLeft !== undefined && { paddingLeft: dto.paddingLeft }),
      ...(dto.paddingRight !== undefined && { paddingRight: dto.paddingRight }),
      ...(dto.height !== undefined && { height: dto.height }),
      ...(dto.width !== undefined && { width: dto.width }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.pageStructInfo.update({
        where: { uid },
        data,
      });
      logger.log("PageStruct updated", { uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (mediaUid: string, uid: string): Promise<void> => {
    await this.getByUid(mediaUid, uid);
    await prisma.pageStructInfo.delete({ where: { uid } });
    logger.log("PageStruct deleted", { uid });
  };
}