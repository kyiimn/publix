import { Request, Response, NextFunction } from "express";
import { PageLayoutService } from "./page-layout.service";
import { pageLayoutListQuerySchema, uidParamSchema, createPageLayoutSchema, savePageLayoutSchema, copyToEditionSchema, createNewPageLayoutSchema, proofPageLayoutSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@paper-gen/db";

export class PageLayoutController {
  constructor(private readonly _service: PageLayoutService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = pageLayoutListQuerySchema.parse(req.query);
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
      const dto = createPageLayoutSchema.parse(req.body);
      const entity = await this._service.create(user.companyUid, dto.planUid, dto.editionUid, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.EDITOR,
        entityType: "PageLayout",
        entityUid: entity.uid,
        after: { planUid: dto.planUid, editionUid: dto.editionUid, status: entity.status },
      });

      res.status(201).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  createNewPage = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createNewPageLayoutSchema.parse(req.body);
      const result = await this._service.createNewPage(user.companyUid, user.uid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.EDITOR,
        entityType: "PagePlan",
        entityUid: result.uid,
        after: { pageName: dto.pageName, page: dto.page, mediaUid: dto.mediaUid },
      });

      res.status(201).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  open = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const result = await this._service.open(user.companyUid, uid, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_OPEN,
        module: LogModule.EDITOR,
        entityType: "PageLayout",
        entityUid: uid,
        before: { status: result.status, version: result.version, isLock: result.status !== "PRESS" },
        after: { status: result.status, version: result.version, isLock: result.status !== "PRESS", lockUserUid: result.status !== "PRESS" ? user.uid : null },
      });

      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  save = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = savePageLayoutSchema.parse(req.body);
      const result = await this._service.save(user.companyUid, uid, user.uid, dto.documentData);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_SAVE,
        module: LogModule.EDITOR,
        entityType: "PageLayout",
        entityUid: uid,
        before: { version: result.version - 1 },
        after: { version: result.version, status: result.status },
        metadata: { version: result.version },
      });

      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  press = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = savePageLayoutSchema.parse(req.body);
      const result = await this._service.press(user.companyUid, uid, user.uid, dto.documentData);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_PRESS,
        module: LogModule.EDITOR,
        entityType: "PageLayout",
        entityUid: uid,
        before: { status: "EDIT", version: result.version - 1 },
        after: { status: result.status, version: result.version, pressedCount: result.pressedCount },
        metadata: { version: result.version, pressedCount: result.pressedCount },
      });

      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  unpress = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const result = await this._service.unpress(user.companyUid, uid, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_UNPRESS,
        module: LogModule.EDITOR,
        entityType: "PageLayout",
        entityUid: uid,
        before: { status: "PRESS" },
        after: { status: result.status, version: result.version },
        metadata: { version: result.version },
      });

      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  close = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.close(user.companyUid, uid, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_CLOSE,
        module: LogModule.EDITOR,
        entityType: "PageLayout",
        entityUid: uid,
        before: { isLock: true },
        after: { isLock: false, lockUserUid: null },
      });

      res.status(204).end();
    } catch (error) {
      next(error);
    }
  };

  unlock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.unlock(user.companyUid, uid, user.uid, user.isAdmin);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UNLOCK,
        module: LogModule.EDITOR,
        entityType: "PageLayout",
        entityUid: uid,
        before: { isLock: true, lockUserUid: null },
        after: { isLock: false, lockUserUid: null },
      });

      res.status(204).end();
    } catch (error) {
      next(error);
    }
  };

  copyToEdition = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = copyToEditionSchema.parse(req.body);
      const result = await this._service.copyToEdition(user.companyUid, uid, dto.editionUid, user.uid, dto.documentData);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_COPY,
        module: LogModule.EDITOR,
        entityType: "PageLayout",
        entityUid: result.uid,
        after: { sourceUid: uid, targetEditionUid: dto.editionUid, version: result.version },
      });

      res.status(201).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  proof = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = proofPageLayoutSchema.parse(req.body);
      const { controlUid, snapshotPath } = await this._service.proof(user.companyUid, uid, user.uid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.PROOF_PRINT,
        module: LogModule.EDITOR,
        entityType: "ProofPrintControl",
        entityUid: controlUid,
        after: { printerUid: dto.printerUid, targetUid: uid, snapshotPath },
      });

      res.status(201).json({ ok: true, data: null });
    } catch (error) {
      next(error);
    }
  };
}