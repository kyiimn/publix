import { Request, Response, NextFunction } from "express";
import { PageStructService } from "./page-struct.service";
import { createPageStructSchema, updatePageStructSchema, uidParamSchema } from "./page-struct.types";
import { requireScopeMedia } from "@/lib/request-guards";

export class PageStructController {
  constructor(private readonly _service: PageStructService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: mediaUid } = requireScopeMedia(req);
      const items = await this._service.getAll(mediaUid);
      res.status(200).json({ ok: true, data: { items, total: items.length } });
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
      const dto = createPageStructSchema.parse(req.body);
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
      const dto = updatePageStructSchema.parse(req.body);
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