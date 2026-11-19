import { Request, Response, NextFunction } from "express";
import { UserService } from "@/modules/admin/user/user.service";
import { createUserSchema, updateUserSchema, uidParamSchema, userListQuerySchema, checkLoginIdSchema } from "@publix/cts-dto";
import { requireScopeCompany } from "@/lib/request-guards";
import type { UserEntity } from "@/modules/admin/user/user.types";
import { logService } from "@/modules/log/log.service";
import { extractSystemActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

const formatUser = (entity: UserEntity) => ({
  uid: entity.uid,
  deptUid: entity.deptUid,
  companyUid: entity.companyUid,
  companyName: entity.companyName,
  deptName: entity.deptName,
  loginId: entity.loginId,
  name: entity.name,
  email: entity.email,
  isAdmin: entity.isAdmin,
  isPlanner: entity.isPlanner,
  isEditor: entity.isEditor,
  isAd: entity.isAd,
  isPrintControl: entity.isPrintControl,
  isUse: entity.isUse,
  mediaUid: entity.mediaUid,
  mediaName: entity.mediaName,
  createdAt: entity.createdAt.toISOString(),
  updatedAt: entity.updatedAt.toISOString(),
});

/**
 * System-scoped User controller.
 * Differs from Admin UserController: companyUid comes from URL param
 * (validated by validateSystemCompanyScope middleware) instead of JWT.
 */
export class SystemUserController {
  constructor(private readonly _service: UserService) {}

  /**
   * GET /system/company/:companyUid/user — List all users for a company.
   * @param req - Express request with scopeCompany from middleware
   * @param res - Express response
   * @param next - Express next middleware
   */
  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const query = userListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(companyUid, query);
      const formatted = items.map(formatUser);
      res.status(200).json({ ok: true, data: { items: formatted, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /system/company/:companyUid/user/:uid — Get a single user.
   * @param req - Express request with scopeCompany and uid param
   * @param res - Express response
   * @param next - Express next middleware
   */
  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const { uid } = uidParamSchema.parse(req.params);
      const user = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: formatUser(user) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /system/company/:companyUid/user — Create a user under a company.
   * @param req - Express request with scopeCompany and create body
   * @param res - Express response
   * @param next - Express next middleware
   */
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const dto = createUserSchema.parse(req.body);
      const user = await this._service.create(companyUid, dto);

      const actor = extractSystemActor(companyUid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.SYSTEM,
        entityType: "UserInfo",
        entityUid: user.uid,
        after: { name: dto.name, loginId: dto.loginId },
      });

      res.status(201).json({ ok: true, data: formatUser(user) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /system/company/:companyUid/user/:uid — Update a user.
   * @param req - Express request with scopeCompany, uid param, and update body
   * @param res - Express response
   * @param next - Express next middleware
   */
  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateUserSchema.parse(req.body);
      const user = await this._service.update(companyUid, uid, dto);

      const actor = extractSystemActor(companyUid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.SYSTEM,
        entityType: "UserInfo",
        entityUid: uid,
        after: { name: dto.name },
      });

      res.status(200).json({ ok: true, data: formatUser(user) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /system/company/:companyUid/user/:uid — Delete a user.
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
        entityType: "UserInfo",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /system/company/:companyUid/user/check-loginId — Check loginId availability.
   * @param req - Express request with loginId query param
   * @param res - Express response
   * @param next - Express next middleware
   */
  checkLoginId = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { loginId } = checkLoginIdSchema.parse(req.query);
      const result = await this._service.checkLoginId(loginId);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}