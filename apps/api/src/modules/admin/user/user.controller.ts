import { Request, Response, NextFunction } from "express";
import { UserService } from "./user.service";
import { createUserSchema, updateUserSchema, uidParamSchema, userListQuerySchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class UserController {
  constructor(private readonly _service: UserService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = userListQuerySchema.parse(req.query);
      const { items, total } = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total, page: query.page, limit: query.limit } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const user = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: user });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = createUserSchema.parse(req.body);
      const user = await this._service.create(companyUid, dto);
      res.status(201).json({ ok: true, data: user });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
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
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(companyUid, uid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}