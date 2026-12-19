import { Request, Response, NextFunction } from "express";
import { UserService } from "@/modules/admin/user/user.service";
import { createUserSchema, updateUserSchema, uidParamSchema, userListQuerySchema } from "@publix/dtp-dto";
import { requireScopeCompany } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractSystemActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";

export class SystemUserController {
  constructor(private readonly _service: UserService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const query = userListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const { uid } = uidParamSchema.parse(req.params);
      res.status(200).json({ ok: true, data: await this._service.getByUid(companyUid, uid) });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const dto = createUserSchema.parse(req.body);
      const user = await this._service.create(companyUid, dto);
      const actor = extractSystemActor(companyUid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.ADMIN,
        entityType: "User",
        entityUid: user.uid,
        after: { loginId: dto.loginId, name: dto.name, companyRole: dto.companyRole },
      });
      res.status(201).json({ ok: true, data: user });
    } catch (error) {
      next(error);
    }
  };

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
        module: LogModule.ADMIN,
        entityType: "User",
        entityUid: uid,
        after: { name: dto.name, companyRole: dto.companyRole, isUse: dto.isUse },
      });
      res.status(200).json({ ok: true, data: user });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid: companyUid } = requireScopeCompany(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(companyUid, uid);
      const actor = extractSystemActor(companyUid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.ADMIN,
        entityType: "User",
        entityUid: uid,
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}
