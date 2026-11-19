import { Request, Response, NextFunction } from "express";
import { PagePlanService } from "./daily-plan.service";
import {
  createPagePlanSchema,
  updatePagePlanSchema,
  uidParamSchema,
  pagePlanListQuerySchema,
  nextPubDateQuerySchema,
  generateDailySchema,
} from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

export class PagePlanController {
  constructor(private readonly _service: PagePlanService) { }

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = pagePlanListQuerySchema.parse(req.query);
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
      const dto = createPagePlanSchema.parse(req.body);
      const entity = await this._service.create(user.companyUid, dto, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.PLANNER,
        entityType: "PagePlan",
        entityUid: entity.uid,
        after: { page: dto.page, pageName: dto.pageName },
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
      const dto = updatePagePlanSchema.parse(req.body);
      const entity = await this._service.update(user.companyUid, uid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.PLANNER,
        entityType: "PagePlan",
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
        entityType: "PagePlan",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  getPublishByDate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = pagePlanListQuerySchema.parse(req.query);
      const result = await this._service.getPublishByDate(companyUid, query);
      if (!result) {
        res.status(404).json({ ok: false, message: "해당 게재일의 Publish가 없습니다.", code: "PUBLISH_NOT_FOUND" });
        return;
      }
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  getNextPubDate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = nextPubDateQuerySchema.parse(req.query);
      const result = await this._service.getNextPubDate(companyUid, query);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  generateDaily = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = generateDailySchema.parse(req.body);
      const result = await this._service.generateDaily(user.companyUid, dto, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.GENERATE_DAILY,
        module: LogModule.PLANNER,
        entityType: "PagePlan",
        after: { publishUid: result.publish.uid, copiedCount: result.copiedCount },
        metadata: { mediaUid: dto.mediaUid, pubDate: dto.pubDate },
      });

      res.status(201).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}