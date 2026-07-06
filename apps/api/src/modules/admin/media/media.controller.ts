import { Request, Response, NextFunction } from "express";
import { MediaService } from "./media.service";
import { createMediaSchema, updateMediaSchema } from "./media.types";
import { mediaScopeParamSchema } from "@paper-gen/dto";

export class MediaController {
  constructor(private readonly _service: MediaService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const companyUid = req.user!.companyUid;
      const items = await this._service.getAll(companyUid);
      res.status(200).json({ ok: true, data: { items, total: items.length } });
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.status(200).json({ ok: true, data: req.scopeMedia });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const companyUid = req.user!.companyUid;
      const dto = createMediaSchema.parse(req.body);
      const media = await this._service.create(companyUid, dto);
      res.status(201).json({ ok: true, data: media });
    } catch (error) {
      next(error);
    }
  };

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