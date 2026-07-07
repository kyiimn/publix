import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateSectionRequest, UpdateSectionRequest } from "@paper-gen/dto";

const logger = createLogger("SectionService");

export class SectionService {
  getAll = async (mediaUid: string) => {
    return prisma.sectionInfo.findMany({
      where: { mediaUid },
      orderBy: { sort: "asc" },
    });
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