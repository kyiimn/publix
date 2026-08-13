import { Request, Response, NextFunction } from "express";
import { AdLayoutService } from "./ad-layout.service";
import { adLayoutListQuerySchema, uidParamSchema, createAdLayoutSchema, saveAdLayoutSchema, copyAdLayoutToEditionSchema, createAdLayoutBatchSchema, syncAdLayoutBatchSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class AdLayoutController {
  constructor(private readonly _service: AdLayoutService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = adLayoutListQuerySchema.parse(req.query);
      const { items, total } = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const entity = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const dto = createAdLayoutSchema.parse(req.body);
      const entity = await this._service.create(companyUid, dto.planUid, dto.editionUid, dto.adRegionUid, userUid);
      res.status(201).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  createBatch = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const dto = createAdLayoutBatchSchema.parse(req.body);
      const items = await this._service.createBatch(companyUid, dto, userUid);
      res.status(201).json({ ok: true, data: { items } });
    } catch (error) {
      next(error);
    }
  };

  syncBatch = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const dto = syncAdLayoutBatchSchema.parse(req.body);
      const items = await this._service.syncBatch(companyUid, dto, userUid);
      res.status(200).json({ ok: true, data: { items } });
    } catch (error) {
      next(error);
    }
  };

  open = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const result = await this._service.open(companyUid, uid, userUid);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  save = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = saveAdLayoutSchema.parse(req.body);
      const result = await this._service.save(companyUid, uid, userUid, dto.documentData, dto.adUid);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  press = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = saveAdLayoutSchema.parse(req.body);
      const result = await this._service.press(companyUid, uid, userUid, dto.documentData, dto.adUid);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  unpress = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const result = await this._service.unpress(companyUid, uid, userUid);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  close = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.close(companyUid, uid, userUid);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  };

  unlock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: userUid, companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.unlock(companyUid, uid, userUid);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  };

  copyToEdition = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = copyAdLayoutToEditionSchema.parse(req.body);
      const result = await this._service.copyToEdition(companyUid, uid, dto.editionUid, userUid, dto.documentData);
      res.status(201).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}