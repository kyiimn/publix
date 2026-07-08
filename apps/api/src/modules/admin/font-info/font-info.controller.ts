import { Request, Response, NextFunction } from "express";
import { FontInfoService } from "./font-info.service";
import { createFontInfoSchema, updateFontInfoSchema, uidParamSchema, fontInfoListQuerySchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class FontInfoController {
  constructor(private readonly _service: FontInfoService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = fontInfoListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const fontInfo = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: fontInfo });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = createFontInfoSchema.parse(req.body);
      const fontInfo = await this._service.create(companyUid, dto);
      res.status(201).json({ ok: true, data: fontInfo });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateFontInfoSchema.parse(req.body);
      const fontInfo = await this._service.update(companyUid, uid, dto);
      res.status(200).json({ ok: true, data: fontInfo });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(companyUid, uid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}