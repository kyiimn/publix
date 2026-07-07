import { Request, Response, NextFunction } from "express";
import { AdRegionService } from "./ad-region.service";
import { createAdRegionSchema, updateAdRegionSchema, uidParamSchema, adRegionListQuerySchema } from "@paper-gen/dto";
import { requireScopeMedia } from "@/lib/request-guards";

export class AdRegionController {
  constructor(private readonly _service: AdRegionService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: mediaUid } = requireScopeMedia(req);
      const query = adRegionListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(mediaUid, query);
      res.status(200).json({ ok: true, data: { items, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: mediaUid } = requireScopeMedia(req);
      const { uid } = uidParamSchema.parse(req.params);
      const entity = await this._service.getByUid(mediaUid, uid);
      res.status(200).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: mediaUid } = requireScopeMedia(req);
      const dto = createAdRegionSchema.parse(req.body);
      const entity = await this._service.create(mediaUid, dto);
      res.status(201).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: mediaUid } = requireScopeMedia(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateAdRegionSchema.parse(req.body);
      const entity = await this._service.update(mediaUid, uid, dto);
      res.status(200).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: mediaUid } = requireScopeMedia(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(mediaUid, uid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}