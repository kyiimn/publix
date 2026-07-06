import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreatePageStructInput, UpdatePageStructInput } from "./page-struct.types";

const logger = createLogger("PageStructService");

export class PageStructService {
  getAll = async (mediaUid: string) => {
    return prisma.pageStructInfo.findMany({
      where: { mediaUid },
      orderBy: { sort: "asc" },
    });
  };

  getById = async (mediaUid: string, uid: string) => {
    const entity = await prisma.pageStructInfo.findUnique({ where: { uid } });
    if (!entity || entity.mediaUid !== mediaUid) {
      throw new HttpError(404, "PageStruct not found", "NOT_FOUND");
    }
    return entity;
  };

  create = async (mediaUid: string, dto: CreatePageStructInput) => {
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

  update = async (mediaUid: string, uid: string, dto: UpdatePageStructInput) => {
    await this.getById(mediaUid, uid);
    const data = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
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
    await this.getById(mediaUid, uid);
    await prisma.pageStructInfo.delete({ where: { uid } });
    logger.log("PageStruct deleted", { uid });
  };
}