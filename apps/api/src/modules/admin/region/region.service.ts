import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateRegionInput, UpdateRegionInput } from "./region.types";

const logger = createLogger("RegionService");

export class RegionService {
  getAll = async (mediaUid: string) => {
    return prisma.regionInfo.findMany({
      where: { mediaUid },
      orderBy: { sort: "asc" },
    });
  };

  getById = async (mediaUid: string, uid: string) => {
    const entity = await prisma.regionInfo.findUnique({ where: { uid } });
    if (!entity || entity.mediaUid !== mediaUid) {
      throw new HttpError(404, "Region not found", "NOT_FOUND");
    }
    return entity;
  };

  create = async (mediaUid: string, dto: CreateRegionInput) => {
    try {
      const entity = await prisma.regionInfo.create({
        data: { ...dto, mediaUid },
      });
      logger.log("Region created", { uid: entity.uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error, { code: "code" });
    }
  };

  update = async (mediaUid: string, uid: string, dto: UpdateRegionInput) => {
    await this.getById(mediaUid, uid);
    const data = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
    try {
      const entity = await prisma.regionInfo.update({
        where: { uid },
        data,
      });
      logger.log("Region updated", { uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (mediaUid: string, uid: string): Promise<void> => {
    await this.getById(mediaUid, uid);
    await prisma.regionInfo.delete({ where: { uid } });
    logger.log("Region deleted", { uid });
  };
}