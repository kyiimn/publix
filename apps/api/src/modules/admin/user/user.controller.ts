import { Request, Response, NextFunction } from "express";
import { UserService } from "./user.service";
import { createUserSchema, updateUserSchema, uidParamSchema } from "./user.types";

export class UserController {
  constructor(private readonly _service: UserService) {}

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
      const companyUid = req.user!.companyUid;
      const { uid } = uidParamSchema.parse(req.params);
      const user = await this._service.getById(companyUid, uid);
      res.status(200).json({ ok: true, data: user });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const companyUid = req.user!.companyUid;
      const dto = createUserSchema.parse(req.body);
      const user = await this._service.create(companyUid, dto);
      res.status(201).json({ ok: true, data: user });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const companyUid = req.user!.companyUid;
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateUserSchema.parse(req.body);
      const user = await this._service.update(companyUid, uid, dto);
      res.status(200).json({ ok: true, data: user });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const companyUid = req.user!.companyUid;
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(companyUid, uid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}