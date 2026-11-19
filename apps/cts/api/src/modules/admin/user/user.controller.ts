import { Request, Response, NextFunction } from "express";
import { UserService } from "./user.service";
import { createUserSchema, updateUserSchema, uidParamSchema, userListQuerySchema, checkLoginIdSchema } from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";
import type { UserEntity } from "./user.types";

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

export class UserController {
  constructor(private readonly _service: UserService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = userListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(companyUid, query);
      const formatted = items.map(formatUser);
      res.status(200).json({ ok: true, data: { items: formatted, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const user = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: formatUser(user) });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createUserSchema.parse(req.body);
      const created = await this._service.create(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.ADMIN,
        entityType: "UserInfo",
        entityUid: created.uid,
        after: { name: dto.name, loginId: dto.loginId },
      });

      res.status(201).json({ ok: true, data: formatUser(created) });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateUserSchema.parse(req.body);
      const updated = await this._service.update(user.companyUid, uid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.ADMIN,
        entityType: "UserInfo",
        entityUid: uid,
        after: { name: dto.name },
      });

      res.status(200).json({ ok: true, data: formatUser(updated) });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(user.companyUid, uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.ADMIN,
        entityType: "UserInfo",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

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