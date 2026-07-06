import { Request, Response, NextFunction } from "express";
import { MediaService } from "@/modules/admin/media/media.service";
import { createMediaSchema, updateMediaSchema } from "@/modules/admin/media/media.types";
import { mediaScopeParamSchema } from "@paper-gen/dto";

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
      const companyUid = req.scopeCompany!.uid;
      const items = await this._service.getAll(companyUid);
      res.status(200).json({ ok: true, data: { items, total: items.length } });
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
  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.status(200).json({ ok: true, data: req.scopeMedia });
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
      const companyUid = req.scopeCompany!.uid;
      const dto = createMediaSchema.parse(req.body);
      const media = await this._service.create(companyUid, dto);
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
      const { mediaUid } = mediaScopeParamSchema.parse(req.params);
      const dto = updateMediaSchema.parse(req.body);
      const media = await this._service.update(mediaUid, dto);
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
      const { mediaUid } = mediaScopeParamSchema.parse(req.params);
      await this._service.delete(mediaUid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}