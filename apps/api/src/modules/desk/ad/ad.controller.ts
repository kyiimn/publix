import { Request, Response, NextFunction } from "express";
import { AdService } from "./ad.service";
import { createAdSchema, updateAdSchema, uidParamSchema, adListQuerySchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class AdController {
  constructor(private readonly _service: AdService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = adListQuerySchema.parse(req.query);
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
      const ad = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: ad });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = createAdSchema.parse(req.body);
      const ad = await this._service.create(companyUid, dto);
      res.status(201).json({ ok: true, data: ad });
    } catch (error) {
      next(error);
    }
  };

  lock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const ad = await this._service.lock(companyUid, uid, userUid);
      res.status(200).json({ ok: true, data: ad });
    } catch (error) { next(error); }
  };

  unlock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const ad = await this._service.unlock(companyUid, uid, userUid);
      res.status(200).json({ ok: true, data: ad });
    } catch (error) { next(error); }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateAdSchema.parse(req.body);
      const ad = await this._service.update(companyUid, uid, dto, userUid);
      res.status(200).json({ ok: true, data: ad });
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