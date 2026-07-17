import { Request, Response, NextFunction } from "express";
import { ImageService } from "./image.service";
import { createImageSchema, updateImageSchema, uidParamSchema, imageListQuerySchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class ImageController {
  constructor(private readonly _service: ImageService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = imageListQuerySchema.parse(req.query);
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
      const image = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: image });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = createImageSchema.parse(req.body);
      const image = await this._service.create(companyUid, dto);
      res.status(201).json({ ok: true, data: image });
    } catch (error) {
      next(error);
    }
  };

  lock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const image = await this._service.lock(companyUid, uid, userUid);
      res.status(200).json({ ok: true, data: image });
    } catch (error) { next(error); }
  };

  unlock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const image = await this._service.unlock(companyUid, uid, userUid);
      res.status(200).json({ ok: true, data: image });
    } catch (error) { next(error); }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateImageSchema.parse(req.body);
      const image = await this._service.update(companyUid, uid, dto, userUid);
      res.status(200).json({ ok: true, data: image });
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