import { Request, Response, NextFunction } from "express";
import { MediaAiModelsService } from "./media-ai-models.service";
import { aiModelsQuerySchema } from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";

/**
 * Admin-scoped MediaAI models controller.
 * `mediaUid` comes from URL param, query params (type, apiKey, apiUrl) drive resolution.
 */
export class MediaAiModelsController {
  constructor(private readonly _service: MediaAiModelsService) {}

  /**
   * GET /admin/media/:uid/ai/models — List available AI models for a media's provider config.
   * @param req - Express request with authenticated user, uid param, and query (type, apiKey, apiUrl?)
   * @param res - Express response
   * @param next - Express next middleware
   */
  getModels = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      requireUser(req);
      const { uid } = req.params as { uid: string };
      const query = aiModelsQuerySchema.parse(req.query);
      const result = await this._service.getModels(uid, query);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}