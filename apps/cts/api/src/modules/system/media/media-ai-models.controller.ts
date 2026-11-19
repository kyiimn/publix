import { Request, Response, NextFunction } from "express";
import { MediaAiModelsService } from "@/modules/admin/media/media-ai-models.service";
import { aiModelsQuerySchema } from "@publix/cts-dto";
import { requireScopeCompany, requireScopeMedia } from "@/lib/request-guards";

/**
 * System-scoped MediaAI models controller.
 * `companyUid` from URL param (validated by validateSystemCompanyScope middleware),
 * `mediaUid` resolved by validateSystemMediaScope into req.scopeMedia.
 */
export class SystemMediaAiModelsController {
  constructor(private readonly _service: MediaAiModelsService) {}

  /**
   * GET /system/company/:companyUid/media/:mediaUid/ai/models — List available AI models.
   * @param req - Express request with scopeMedia and query (type, apiKey, apiUrl?)
   * @param res - Express response
   * @param next - Express next middleware
   */
  getModels = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      requireScopeCompany(req);
      const { uid: mediaUid } = requireScopeMedia(req);
      const query = aiModelsQuerySchema.parse(req.query);
      const result = await this._service.getModels(mediaUid, query);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}