import { Request, Response, NextFunction } from "express";
import { PageTemplateService } from "./page-template.service";
import { createPageTemplateSchema, updatePageTemplateSchema, copyPageTemplateSchema, uidParamSchema, pageTemplateListQuerySchema } from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

export class PageTemplateController {
  constructor(private readonly _service: PageTemplateService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = pageTemplateListQuerySchema.parse(req.query);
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
      const entity = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createPageTemplateSchema.parse(req.body);
      const entity = await this._service.create(user.companyUid, dto, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.PLANNER,
        entityType: "PageTemplate",
        entityUid: entity.uid,
        after: { title: dto.title, mediaUid: dto.mediaUid },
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
      const dto = updatePageTemplateSchema.parse(req.body);
      const entity = await this._service.update(user.companyUid, uid, dto, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.PLANNER,
        entityType: "PageTemplate",
        entityUid: uid,
        after: { title: dto.title },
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
        entityType: "PageTemplate",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  copy = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = copyPageTemplateSchema.parse(req.body);
      const entity = await this._service.copy(user.companyUid, uid, dto, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_COPY,
        module: LogModule.PLANNER,
        entityType: "PageTemplate",
        entityUid: entity.uid,
        after: { sourceUid: uid },
      });

      res.status(201).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };
}