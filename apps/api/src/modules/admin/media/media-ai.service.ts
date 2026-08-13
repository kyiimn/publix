import { prisma } from "@paper-gen/db";
import { createLogger, ErrorCode } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { UpsertMediaAiRequest, MediaAiResponse } from "@paper-gen/dto";

const logger = createLogger("MediaAiService");

/** Prisma select shape for MediaAIInfo → MediaAiResponse. */
const AI_SELECT = {
  uid: true,
  mediaUid: true,
  type: true,
  apiKey: true,
  apiUrl: true,
  apiModel: true,
  isUse: true,
} as const;

/**
 * Format a Prisma MediaAIInfo row into a MediaAiResponse.
 * No transformation needed — select already matches the response shape.
 * Kept as an explicit function for clarity and future-proofing.
 * @param ai - Prisma MediaAIInfo row (with AI_SELECT shape)
 * @returns Response DTO
 */
const formatAi = (ai: {
  uid: string;
  mediaUid: string;
  type: "NONE" | "OPENAI" | "CLAUDE" | "GEMINI" | "CUSTOM";
  apiKey: string | null;
  apiUrl: string | null;
  apiModel: string | null;
  isUse: boolean;
}): MediaAiResponse => ai;

export class MediaAiService {
  /**
   * Get the AI config for a media. Returns a NONE-typed placeholder when
   * no MediaAIInfo row exists yet (1:1 relation, lazily created on first upsert).
   * @param companyUid - Owning company uid — verified against media.companyUid
   * @param mediaUid - Target media UID
   * @returns MediaAiResponse (placeholder if none exists)
   * @throws {HttpError} 404 if media not found, 403 if media belongs to another company
   */
  getByMediaUid = async (companyUid: string, mediaUid: string): Promise<MediaAiResponse> => {
    const media = await prisma.mediaInfo.findUnique({
      where: { uid: mediaUid },
      select: { companyUid: true },
    });
    if (!media) {
      throw new HttpError(404, "Media not found", ErrorCode.NOT_FOUND);
    }
    if (media.companyUid !== companyUid) {
      throw new HttpError(403, "Media does not belong to your company", ErrorCode.MEDIA_SCOPE_MISMATCH);
    }
    const ai = await prisma.mediaAIInfo.findUnique({
      where: { mediaUid },
      select: AI_SELECT,
    });
    if (!ai) {
      return {
        uid: "",
        mediaUid,
        type: "NONE",
        apiKey: null,
        apiUrl: null,
        apiModel: null,
        isUse: true,
      };
    }
    return formatAi(ai);
  };

  /**
   * Upsert (create or update) the AI config for a media.
   * MediaAIInfo has a unique constraint on `mediaUid` (1:1 with MediaInfo),
   * so this is an upsert keyed by mediaUid.
   *
   * When `type === "NONE"`, apiKey/apiUrl/apiModel are cleared to null
   * regardless of the request payload (defensive: schema already nullishes them
   * for NONE, but we enforce server-side too).
   *
   * @param companyUid - Owning company uid — verified against media.companyUid
   * @param mediaUid - Target media UID
   * @param dto - Validated upsert payload
   * @returns The resulting MediaAiResponse
   * @throws {HttpError} 404 if media not found, 403 if media belongs to another company
   */
  upsertByMediaUid = async (
    companyUid: string,
    mediaUid: string,
    dto: UpsertMediaAiRequest,
  ): Promise<MediaAiResponse> => {
    const media = await prisma.mediaInfo.findUnique({
      where: { uid: mediaUid },
      select: { companyUid: true },
    });
    if (!media) {
      throw new HttpError(404, "Media not found", ErrorCode.NOT_FOUND);
    }
    if (media.companyUid !== companyUid) {
      throw new HttpError(403, "Media does not belong to your company", ErrorCode.MEDIA_SCOPE_MISMATCH);
    }

    const isNone = dto.type === "NONE";
    const data = {
      type: dto.type,
      apiKey: isNone ? null : dto.apiKey ?? null,
      apiUrl: isNone ? null : (dto.apiUrl ?? null),
      apiModel: isNone ? null : (dto.apiModel ?? null),
      isUse: dto.isUse,
    };

    try {
      const ai = await prisma.mediaAIInfo.upsert({
        where: { mediaUid },
        create: { mediaUid, ...data },
        update: data,
        select: AI_SELECT,
      });
      logger.log("MediaAI upserted", { mediaUid, type: ai.type });
      return formatAi(ai);
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };
}