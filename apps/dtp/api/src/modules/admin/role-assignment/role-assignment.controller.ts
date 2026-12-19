import { Request, Response, NextFunction } from "express";
import { RoleAssignmentService } from "./role-assignment.service";
import {
  createRoleAssignmentSchema,
  roleAssignmentListQuerySchema,
  uidParamSchema,
  updateRoleAssignmentSchema,
} from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";

export class RoleAssignmentController {
  constructor(private readonly _service: RoleAssignmentService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = roleAssignmentListQuerySchema.parse(req.query);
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
      res.status(200).json({ ok: true, data: await this._service.getByUid(companyUid, uid) });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createRoleAssignmentSchema.parse(req.body);
      const created = await this._service.create(user.companyUid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.ADMIN,
        entityType: "RoleAssignment",
        entityUid: created.uid,
        after: created,
      });
      res.status(201).json({ ok: true, data: created });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const before = await this._service.getByUid(user.companyUid, uid);
      const dto = updateRoleAssignmentSchema.parse(req.body);
      const updated = await this._service.update(user.companyUid, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.ADMIN,
        entityType: "RoleAssignment",
        entityUid: uid,
        before,
        after: updated,
      });
      res.status(200).json({ ok: true, data: updated });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const before = await this._service.getByUid(user.companyUid, uid);
      await this._service.delete(user.companyUid, uid);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.ADMIN,
        entityType: "RoleAssignment",
        entityUid: uid,
        before,
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}
