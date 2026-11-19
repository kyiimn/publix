import { Request, Response, NextFunction } from "express";
import { WeekPlanService } from "./week-plan.service";
import {
  createWeekPlanSchema,
  updateWeekPlanSchema,
  uidParamSchema,
  weekPlanListQuerySchema,
  copyWeekPlanSchema,
} from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

export class WeekPlanController {
  constructor(private readonly _service: WeekPlanService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = weekPlanListQuerySchema.parse(req.query);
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
      const user = requireUser(req);
      const dto = createWeekPlanSchema.parse(req.body);
      const entity = await this._service.create(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.PLANNER,
        entityType: "WeekPlan",
        entityUid: entity.uid,
        after: { day: dto.day, sectionUid: dto.sectionUid, mediaUid: dto.mediaUid },
      });

      res.status(201).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateWeekPlanSchema.parse(req.body);
      const entity = await this._service.update(user.companyUid, uid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.PLANNER,
        entityType: "WeekPlan",
        entityUid: uid,
      });

      res.status(200).json({ ok: true, data: entity });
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
        module: LogModule.PLANNER,
        entityType: "WeekPlan",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  copyToDay = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = copyWeekPlanSchema.parse(req.body);
      const result = await this._service.copyToDay(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.COPY_TO_DAY,
        module: LogModule.PLANNER,
        entityType: "WeekPlan",
        after: { deleted: result.deleted, created: result.created },
      });

      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}