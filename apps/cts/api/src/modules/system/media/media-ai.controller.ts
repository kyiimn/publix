import { Request, Response, NextFunction } from "express";
import { MediaAiService } from "@/modules/admin/media/media-ai.service";
import { upsertMediaAiSchema } from "@publix/cts-dto";
import { requireScopeCompany, requireScopeMedia } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractSystemActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

/**
 * System-scoped MediaAI controller.
 * Differs from admin MediaAiController: companyUid comes from URL param
 * (validated by validateSystemCompanyScope middleware) and mediaUid is
 * resolved by validateSystemMediaScope middleware into req.scopeMedia.
 */
export class SystemMediaAiController {
  constructor(private readonly _service: MediaAiService) {}

  /**
   * GET /system/company/:companyUid/media/:mediaUid/ai — Get the AI config for a media.
   * @param req - Express request with scopeMedia from middleware
   * @param res - Express response
   * @param next - Express next middleware
   */
  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const { uid: mediaUid } = requireScopeMedia(req);
      const ai = await this._service.getByMediaUid(companyUid, mediaUid);
      res.status(200).json({ ok: true, data: ai });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PUT /system/company/:companyUid/media/:mediaUid/ai — Upsert the AI config for a media.
   * @param req - Express request with scopeMedia and upsert body
   * @param res - Express response
   * @param next - Express next middleware
   */
  upsertByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const { uid: mediaUid } = requireScopeMedia(req);
      const dto = upsertMediaAiSchema.parse(req.body);
      const ai = await this._service.upsertByMediaUid(companyUid, mediaUid, dto);

      const actor = extractSystemActor(companyUid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPSERT,
        module: LogModule.SYSTEM,
        entityType: "MediaAIInfo",
        entityUid: mediaUid,
        after: { type: dto.type, isUse: dto.isUse },
      });

      res.status(200).json({ ok: true, data: ai });
    } catch (error) {
      next(error);
    }
  };
}