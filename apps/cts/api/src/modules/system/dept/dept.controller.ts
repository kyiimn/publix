import { Request, Response, NextFunction } from "express";
import { DeptService } from "@/modules/admin/dept/dept.service";
import { createDeptSchema, updateDeptSchema, uidParamSchema, deptListQuerySchema } from "@publix/cts-dto";
import { requireScopeCompany } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractSystemActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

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
      const query = deptListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total, ...(page && { page, limit }) } });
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

      const actor = extractSystemActor(companyUid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.SYSTEM,
        entityType: "DeptInfo",
        entityUid: dept.uid,
        after: { name: dto.name, deptId: dto.deptId },
      });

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

      const actor = extractSystemActor(companyUid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.SYSTEM,
        entityType: "DeptInfo",
        entityUid: uid,
        after: { name: dto.name },
      });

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

      const actor = extractSystemActor(companyUid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.SYSTEM,
        entityType: "DeptInfo",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}