import { Request, Response, NextFunction } from "express";
import { DeptService } from "@/modules/admin/dept/dept.service";
import { createDeptSchema, updateDeptSchema, uidParamSchema } from "@/modules/admin/dept/dept.types";
import { requireScopeCompany } from "@/lib/request-guards";

/**
 * System-scoped Dept controller.
 * Differs from Admin DeptController: companyUid comes from URL param
 * (validated by validateSystemCompanyScope middleware) instead of JWT.
 */
export class SystemDeptController {
  constructor(private readonly _service: DeptService) {}

  /**
   * GET /system/company/:companyUid/dept — List all depts for a company.
   * @param req - Express request with scopeCompany from middleware
   * @param res - Express response
   * @param next - Express next middleware
   */
  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const items = await this._service.getAll(companyUid);
      res.status(200).json({ ok: true, data: { items, total: items.length } });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /system/company/:companyUid/dept/:uid — Get a single dept.
   * @param req - Express request with scopeCompany and uid param
   * @param res - Express response
   * @param next - Express next middleware
   */
  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dept = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: dept });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /system/company/:companyUid/dept — Create a dept under a company.
   * @param req - Express request with scopeCompany and create body
   * @param res - Express response
   * @param next - Express next middleware
   */
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const dto = createDeptSchema.parse(req.body);
      const dept = await this._service.create(companyUid, dto);
      res.status(201).json({ ok: true, data: dept });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /system/company/:companyUid/dept/:uid — Update a dept.
   * @param req - Express request with scopeCompany, uid param, and update body
   * @param res - Express response
   * @param next - Express next middleware
   */
  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateDeptSchema.parse(req.body);
      const dept = await this._service.update(companyUid, uid, dto);
      res.status(200).json({ ok: true, data: dept });
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /system/company/:companyUid/dept/:uid — Delete a dept.
   * @param req - Express request with scopeCompany and uid param
   * @param res - Express response
   * @param next - Express next middleware
   */
  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(companyUid, uid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}