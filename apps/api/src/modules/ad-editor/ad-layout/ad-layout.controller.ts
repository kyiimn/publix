import { Request, Response, NextFunction } from "express";
import { AdLayoutService } from "./ad-layout.service";
import { adLayoutListQuerySchema, uidParamSchema, createAdLayoutSchema, saveAdLayoutSchema, copyAdLayoutToEditionSchema, createAdLayoutBatchSchema, syncAdLayoutBatchSchema, proofPageLayoutSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@paper-gen/db";

export class AdLayoutController {
  constructor(private readonly _service: AdLayoutService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = adLayoutListQuerySchema.parse(req.query);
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
      const dto = createAdLayoutSchema.parse(req.body);
      const entity = await this._service.create(user.companyUid, dto.planUid, dto.editionUid, dto.adRegionUid, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.AD_EDITOR,
        entityType: "PageLayoutAd",
        entityUid: entity.uid,
        after: { planUid: dto.planUid, editionUid: dto.editionUid, adRegionUid: dto.adRegionUid },
      });

      res.status(201).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  createBatch = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createAdLayoutBatchSchema.parse(req.body);
      const items = await this._service.createBatch(user.companyUid, dto, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.BATCH_CREATE,
        module: LogModule.AD_EDITOR,
        entityType: "PageLayoutAd",
        after: { count: items.length },
        metadata: { items: items.map((i) => i.uid) },
      });

      res.status(201).json({ ok: true, data: { items } });
    } catch (error) {
      next(error);
    }
  };

  syncBatch = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = syncAdLayoutBatchSchema.parse(req.body);
      const items = await this._service.syncBatch(user.companyUid, dto, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.BATCH_SYNC,
        module: LogModule.AD_EDITOR,
        entityType: "PageLayoutAd",
        after: { count: items.length },
        metadata: { items: items.map((i) => i.uid) },
      });

      res.status(200).json({ ok: true, data: { items } });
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
        module: LogModule.AD_EDITOR,
        entityType: "PageLayoutAd",
        entityUid: uid,
        before: { status: result.status },
        after: { status: result.status, isLock: true, lockUserUid: user.uid },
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
      const dto = saveAdLayoutSchema.parse(req.body);
      const result = await this._service.save(user.companyUid, uid, user.uid, dto.documentData, dto.adUid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_SAVE,
        module: LogModule.AD_EDITOR,
        entityType: "PageLayoutAd",
        entityUid: uid,
        after: { status: result.status },
        metadata: { adUid: dto.adUid },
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
      const dto = saveAdLayoutSchema.parse(req.body);
      const result = await this._service.press(user.companyUid, uid, user.uid, dto.documentData, dto.adUid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_PRESS,
        module: LogModule.AD_EDITOR,
        entityType: "PageLayoutAd",
        entityUid: uid,
        before: { status: "EDIT" },
        after: { status: result.status, pressedCount: result.pressedCount },
        metadata: { pressedCount: result.pressedCount, adUid: dto.adUid },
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
        module: LogModule.AD_EDITOR,
        entityType: "PageLayoutAd",
        entityUid: uid,
        before: { status: "PRESS" },
        after: { status: result.status },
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
        module: LogModule.AD_EDITOR,
        entityType: "PageLayoutAd",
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
        module: LogModule.AD_EDITOR,
        entityType: "PageLayoutAd",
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
      const dto = copyAdLayoutToEditionSchema.parse(req.body);
      const result = await this._service.copyToEdition(user.companyUid, uid, dto.editionUid, user.uid, dto.documentData);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_COPY,
        module: LogModule.AD_EDITOR,
        entityType: "PageLayoutAd",
        entityUid: result.uid,
        after: { sourceUid: uid, targetEditionUid: dto.editionUid },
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
        module: LogModule.AD_EDITOR,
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