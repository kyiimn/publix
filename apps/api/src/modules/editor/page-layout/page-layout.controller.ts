import { Request, Response, NextFunction } from "express";
import { PageLayoutService } from "./page-layout.service";
import { pageLayoutListQuerySchema, uidParamSchema, createPageLayoutSchema, savePageLayoutSchema, copyToEditionSchema, createNewPageLayoutSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class PageLayoutController {
  constructor(private readonly _service: PageLayoutService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = pageLayoutListQuerySchema.parse(req.query);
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
      const dto = createPageLayoutSchema.parse(req.body);
      const entity = await this._service.create(companyUid, dto.planUid, dto.editionUid, userUid);
      res.status(201).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  createNewPage = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const dto = createNewPageLayoutSchema.parse(req.body);
      const result = await this._service.createNewPage(companyUid, userUid, dto);
      res.status(201).json({ ok: true, data: result });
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
      const dto = savePageLayoutSchema.parse(req.body);
      const result = await this._service.save(companyUid, uid, userUid, dto.documentData);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  press = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid, uid: userUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = savePageLayoutSchema.parse(req.body);
      const result = await this._service.press(companyUid, uid, userUid, dto.documentData);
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
      const dto = copyToEditionSchema.parse(req.body);
      const result = await this._service.copyToEdition(companyUid, uid, dto.editionUid, userUid, dto.documentData);
      res.status(201).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}