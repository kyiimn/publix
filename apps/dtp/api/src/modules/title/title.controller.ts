import { Request, Response, NextFunction } from "express";
import { TitleService } from "./title.service";
import {
  colorOverrideSchema,
  createTitleSchema,
  fontPolicySchema,
  titleListQuerySchema,
  uidParamSchema,
  updateTitleSchema,
} from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";

export class TitleController {
  constructor(private readonly _service: TitleService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = titleListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.list(user.companyUid, user, query);
      res.status(200).json({ ok: true, data: { items, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      res.status(200).json({ ok: true, data: await this._service.getByUid(user.companyUid, user, uid) });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createTitleSchema.parse(req.body);
      const title = await this._service.create(user.companyUid, user, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.TITLE,
        entityType: "Title",
        entityUid: title.uid,
        after: { name: title.name, publicationType: title.publicationType },
      });
      res.status(201).json({ ok: true, data: title });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateTitleSchema.parse(req.body);
      const title = await this._service.update(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.TITLE,
        entityType: "Title",
        entityUid: uid,
        after: { name: dto.name },
      });
      res.status(200).json({ ok: true, data: title });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(user.companyUid, user, uid);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.TITLE,
        entityType: "Title",
        entityUid: uid,
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  getFontPolicy = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      res.status(200).json({ ok: true, data: await this._service.getFontPolicy(user, uid) });
    } catch (error) {
      next(error);
    }
  };

  putFontPolicy = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = fontPolicySchema.parse(req.body);
      const policy = await this._service.putFontPolicy(user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.TITLE,
        entityType: "TitleFontPolicy",
        entityUid: uid,
        after: policy,
      });
      res.status(200).json({ ok: true, data: policy });
    } catch (error) {
      next(error);
    }
  };

  getColorOverride = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      res.status(200).json({ ok: true, data: await this._service.getColorOverride(user, uid) });
    } catch (error) {
      next(error);
    }
  };

  putColorOverride = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = colorOverrideSchema.parse(req.body);
      const override = await this._service.putColorOverride(user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.TITLE,
        entityType: "TitleColorOverride",
        entityUid: uid,
        after: override,
      });
      res.status(200).json({ ok: true, data: override });
    } catch (error) {
      next(error);
    }
  };
}
