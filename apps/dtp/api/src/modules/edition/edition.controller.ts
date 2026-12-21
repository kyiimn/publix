import { Request, Response, NextFunction } from "express";
import { EditionService } from "./edition.service";
import { EditionInitializeService } from "./edition-initialize";
import {
  createEditionSchema,
  editionListQuerySchema,
  editionStatusChangeSchema,
  forkEditionSchema,
  initializeEditionSchema,
  uidParamSchema,
  updateEditionSchema,
} from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";

export class EditionController {
  constructor(
    private readonly _service: EditionService,
    private readonly _initializeService: EditionInitializeService = new EditionInitializeService(),
  ) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = editionListQuerySchema.parse(req.query);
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

  initialize = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const parsed = initializeEditionSchema.safeParse(req.body);
      if (!parsed.success) {
        next(parsed.error);
        return;
      }
      const result = await this._initializeService.initialize(
        user.companyUid,
        user,
        parsed.data,
      );
      res.status(201).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createEditionSchema.parse(req.body);
      const edition = await this._service.create(user.companyUid, user, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.EDITION,
        entityType: "Edition",
        entityUid: edition.uid,
        after: { name: edition.name, titleUid: edition.titleUid },
      });
      res.status(201).json({ ok: true, data: edition });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateEditionSchema.parse(req.body);
      const edition = await this._service.update(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.EDITION,
        entityType: "Edition",
        entityUid: uid,
        after: { name: dto.name },
      });
      res.status(200).json({ ok: true, data: edition });
    } catch (error) {
      next(error);
    }
  };

  changeStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = editionStatusChangeSchema.parse(req.body);
      const { before, after } = await this._service.changeStatus(user.companyUid, user, uid, dto.to);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.STATUS_CHANGE,
        module: LogModule.EDITION,
        entityType: "Edition",
        entityUid: uid,
        before: { status: before.status },
        after: { status: after.status },
      });
      res.status(200).json({ ok: true, data: after });
    } catch (error) {
      next(error);
    }
  };

  fork = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = forkEditionSchema.parse(req.body);
      const edition = await this._service.fork(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.FORK,
        module: LogModule.EDITION,
        entityType: "Edition",
        entityUid: edition.uid,
        after: edition,
        metadata: { sourceUid: uid, newUid: edition.uid, forkReason: dto.forkReason },
      });
      res.status(201).json({ ok: true, data: edition });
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
        module: LogModule.EDITION,
        entityType: "Edition",
        entityUid: uid,
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}
