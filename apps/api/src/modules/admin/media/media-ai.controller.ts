import { Request, Response, NextFunction } from "express";
import { MediaAiService } from "./media-ai.service";
import { upsertMediaAiSchema } from "@paper-gen/dto";
import { requireUser, requireScopeCompany, requireScopeMedia } from "@/lib/request-guards";

/**
 * Admin-scoped MediaAI controller.
 * `companyUid` comes from the JWT (requireUser), `mediaUid` from the URL.
 */
export class MediaAiController {
  constructor(private readonly _service: MediaAiService) {}

  /**
   * GET /admin/media/:uid/ai — Get the AI config for a media.
   * @param req - Express request with authenticated user (companyUid) and uid param
   * @param res - Express response
   * @param next - Express next middleware
   */
  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = req.params as { uid: string };
      const ai = await this._service.getByMediaUid(companyUid, uid);
      res.status(200).json({ ok: true, data: ai });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PUT /admin/media/:uid/ai — Upsert the AI config for a media.
   * @param req - Express request with authenticated user (companyUid), uid param, and upsert body
   * @param res - Express response
   * @param next - Express next middleware
   */
  upsertByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = req.params as { uid: string };
      const dto = upsertMediaAiSchema.parse(req.body);
      const ai = await this._service.upsertByMediaUid(companyUid, uid, dto);
      res.status(200).json({ ok: true, data: ai });
    } catch (error) {
      next(error);
    }
  };
}