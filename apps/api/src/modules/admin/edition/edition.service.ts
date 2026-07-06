import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateEditionInput, UpdateEditionInput } from "./edition.types";

const logger = createLogger("EditionService");

export class EditionService {
  getAll = async (mediaUid: string) => {
    return prisma.editionInfo.findMany({
      where: { mediaUid },
      orderBy: { sort: "asc" },
    });
  };

  getById = async (mediaUid: string, uid: string) => {
    const entity = await prisma.editionInfo.findUnique({ where: { uid } });
    if (!entity || entity.mediaUid !== mediaUid) {
      throw new HttpError(404, "Edition not found", "NOT_FOUND");
    }
    return entity;
  };

  create = async (mediaUid: string, dto: CreateEditionInput) => {
    try {
      const entity = await prisma.editionInfo.create({
        data: { ...dto, mediaUid },
      });
      logger.log("Edition created", { uid: entity.uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error, { id: "id" });
    }
  };

  update = async (mediaUid: string, uid: string, dto: UpdateEditionInput) => {
    await this.getById(mediaUid, uid);
    const data = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
    try {
      const entity = await prisma.editionInfo.update({
        where: { uid },
        data,
      });
      logger.log("Edition updated", { uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (mediaUid: string, uid: string): Promise<void> => {
    await this.getById(mediaUid, uid);
    await prisma.editionInfo.delete({ where: { uid } });
    logger.log("Edition deleted", { uid });
  };
}