import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateMediaInput, UpdateMediaInput } from "./media.types";

const logger = createLogger("MediaService");

export class MediaService {
  getAll = async (companyUid: string) => {
    return prisma.mediaInfo.findMany({
      where: { companyUid },
      orderBy: [{ mediaId: "asc" }],
    });
  };

  create = async (companyUid: string, dto: CreateMediaInput) => {
    try {
      const media = await prisma.mediaInfo.create({
        data: {
          mediaId: dto.mediaId,
          name: dto.name,
          pressNum: dto.pressNum,
          ...(dto.serverJobTime !== undefined && { serverJobTime: dto.serverJobTime }),
          isUse: dto.isUse,
          companyUid,
        },
      });
      logger.log("Media created", { uid: media.uid });
      return media;
    } catch (error) {
      throwPrismaAsHttpError(error, { mediaId: "mediaId", companyUid: "companyUid" });
    }
  };

  update = async (mediaUid: string, dto: UpdateMediaInput) => {
    const data = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.pressNum !== undefined && { pressNum: dto.pressNum }),
      ...(dto.serverJobTime !== undefined && { serverJobTime: dto.serverJobTime }),
      ...(dto.isUse !== undefined && { isUse: dto.isUse }),
    };
    try {
      const media = await prisma.mediaInfo.update({
        where: { uid: mediaUid },
        data,
      });
      logger.log("Media updated", { uid: mediaUid });
      return media;
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  delete = async (mediaUid: string): Promise<void> => {
    await prisma.mediaInfo.delete({ where: { uid: mediaUid } });
    logger.log("Media deleted", { uid: mediaUid });
  };
}