import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateAdRegionInput, UpdateAdRegionInput } from "./ad-region.types";

const logger = createLogger("AdRegionService");

export class AdRegionService {
  getAll = async (mediaUid: string) => {
    return prisma.adRegionInfo.findMany({
      where: { mediaUid },
      orderBy: { sort: "asc" },
    });
  };

  getByUid = async (mediaUid: string, uid: string) => {
    const entity = await prisma.adRegionInfo.findUnique({ where: { uid } });
    if (!entity || entity.mediaUid !== mediaUid) {
      throw new HttpError(404, "AdRegion not found", "NOT_FOUND");
    }
    return entity;
  };

  create = async (mediaUid: string, dto: CreateAdRegionInput) => {
    try {
      const entity = await prisma.adRegionInfo.create({
        data: { ...dto, mediaUid },
      });
      logger.log("AdRegion created", { uid: entity.uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error, { code: "code" });
    }
  };

  update = async (mediaUid: string, uid: string, dto: UpdateAdRegionInput) => {
    await this.getByUid(mediaUid, uid);
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
      ...(dto.sort !== undefined && { sort: dto.sort }),
    };
    try {
      const entity = await prisma.adRegionInfo.update({
        where: { uid },
        data,
      });
      logger.log("AdRegion updated", { uid });
      return entity;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (mediaUid: string, uid: string): Promise<void> => {
    await this.getByUid(mediaUid, uid);
    await prisma.adRegionInfo.delete({ where: { uid } });
    logger.log("AdRegion deleted", { uid });
  };
}