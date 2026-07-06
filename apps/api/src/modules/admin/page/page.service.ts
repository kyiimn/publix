import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreatePageInput, UpdatePageInput } from "./page.types";

const logger = createLogger("PageService");

export class PageService {
  getAll = async (mediaUid: string) => {
    return prisma.pageInfo.findMany({
      where: { mediaUid },
      orderBy: { sort: "asc" },
    });
  };

  getById = async (mediaUid: string, uid: string) => {
    const entity = await prisma.pageInfo.findUnique({ where: { uid } });
    if (!entity || entity.mediaUid !== mediaUid) {
      throw new HttpError(404, "Page not found", "NOT_FOUND");
    }
    return entity;
  };

  create = async (mediaUid: string, dto: CreatePageInput) => {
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

  update = async (mediaUid: string, uid: string, dto: UpdatePageInput) => {
    await this.getById(mediaUid, uid);
    const data = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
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
    await this.getById(mediaUid, uid);
    await prisma.pageInfo.delete({ where: { uid } });
    logger.log("Page deleted", { uid });
  };
}