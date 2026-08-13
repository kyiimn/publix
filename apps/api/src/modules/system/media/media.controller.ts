import { Request, Response, NextFunction } from "express";
import { MediaService } from "@/modules/admin/media/media.service";
import { createMediaSchema, updateMediaSchema, mediaListQuerySchema } from "@paper-gen/dto";
import type { MediaResponse } from "@paper-gen/dto";
import { requireScopeCompany, requireScopeMedia } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractSystemActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@paper-gen/db";

const formatScopeMedia = (media: { company: { name: string }; [k: string]: unknown }) => {
  const { company, ...rest } = media;
  return { ...rest, companyName: company.name };
};

/**
 * System-scoped Media controller.
 * Differs from Admin MediaController: companyUid comes from URL param
 * (validated by validateSystemCompanyScope middleware) instead of JWT.
 */
export class SystemMediaController {
  constructor(private readonly _service: MediaService) {}

  /**
   * GET /system/company/:companyUid/media — List all media for a company.
   * @param req - Express request with scopeCompany from middleware
   * @param res - Express response
   * @param next - Express next middleware
   */
  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const query = mediaListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /system/company/:companyUid/media/:mediaUid — Get a single media.
   * Returns req.scopeMedia directly (already validated by middleware).
   * @param req - Express request with scopeMedia from middleware
   * @param res - Express response
   * @param next - Express next middleware
   */
  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const media = requireScopeMedia(req);
      res.status(200).json({ ok: true, data: formatScopeMedia(media) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /system/company/:companyUid/media — Create a media under a company.
   * @param req - Express request with scopeCompany and create body
   * @param res - Express response
   * @param next - Express next middleware
   */
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const dto = createMediaSchema.parse(req.body);
      const media = await this._service.create(companyUid, dto) as MediaResponse;

      const actor = extractSystemActor(companyUid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.SYSTEM,
        entityType: "MediaInfo",
        entityUid: media.uid,
        after: { name: dto.name },
      });

      res.status(201).json({ ok: true, data: media });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /system/company/:companyUid/media/:mediaUid — Update a media.
   * @param req - Express request with scopeMedia and update body
   * @param res - Express response
   * @param next - Express next middleware
   */
  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const { uid: mediaUid } = requireScopeMedia(req);
      const dto = updateMediaSchema.parse(req.body);
      const media = await this._service.update(companyUid, mediaUid, dto);

      const actor = extractSystemActor(companyUid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.SYSTEM,
        entityType: "MediaInfo",
        entityUid: mediaUid,
        after: { name: dto.name },
      });

      res.status(200).json({ ok: true, data: media });
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /system/company/:companyUid/media/:mediaUid — Delete a media.
   * @param req - Express request with scopeMedia
   * @param res - Express response
   * @param next - Express next middleware
   */
  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const { uid: mediaUid } = requireScopeMedia(req);
      await this._service.delete(companyUid, mediaUid);

      const actor = extractSystemActor(companyUid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.SYSTEM,
        entityType: "MediaInfo",
        entityUid: mediaUid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}