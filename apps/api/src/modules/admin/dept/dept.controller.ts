import { Request, Response, NextFunction } from "express";
import { DeptService } from "./dept.service";
import { createDeptSchema, updateDeptSchema, uidParamSchema, deptListQuerySchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class DeptController {
  constructor(private readonly _service: DeptService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = deptListQuerySchema.parse(req.query);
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
      const dept = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: dept });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = createDeptSchema.parse(req.body);
      const dept = await this._service.create(companyUid, dto);
      res.status(201).json({ ok: true, data: dept });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateDeptSchema.parse(req.body);
      const dept = await this._service.update(companyUid, uid, dto);
      res.status(200).json({ ok: true, data: dept });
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