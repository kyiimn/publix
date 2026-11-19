import { Request, Response, NextFunction } from "express";
import { AdService } from "./ad.service";
import { createAdSchema, updateAdSchema, uidParamSchema, adListQuerySchema } from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

export class AdController {
  constructor(private readonly _service: AdService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = adListQuerySchema.parse(req.query);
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
      const ad = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: ad });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);

      const raw = req.body as Record<string, unknown>;
      const coerced = {
        ...raw,
        page: typeof raw.page === "string" ? Number(raw.page) : raw.page,
        baseCode: typeof raw.baseCode === "string" ? Number(raw.baseCode) : raw.baseCode,
        height: typeof raw.height === "string" ? Number(raw.height) : raw.height,
        width: typeof raw.width === "string" ? Number(raw.width) : raw.width,
        resolution: typeof raw.resolution === "string" ? Number(raw.resolution) : raw.resolution,
        fileSize: typeof raw.fileSize === "string" ? Number(raw.fileSize) : raw.fileSize,
        isFixed: typeof raw.isFixed === "string" ? raw.isFixed === "true" : raw.isFixed,
        isLock: typeof raw.isLock === "string" ? raw.isLock === "true" : raw.isLock,
        version: typeof raw.version === "string" ? Number(raw.version) : raw.version,
      };

      const dto = createAdSchema.parse(coerced);
      const file = req.file
        ? { buffer: req.file.buffer, originalName: req.file.originalname }
        : undefined;

      const ad = await this._service.create(user.companyUid, dto, file, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.DESK,
        entityType: "Ad",
        entityUid: ad.uid,
        after: { title: dto.title, mediaUid: dto.mediaUid, pubDate: dto.pubDate },
      });

      res.status(201).json({ ok: true, data: ad });
    } catch (error) {
      next(error);
    }
  };

  lock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const ad = await this._service.lock(user.companyUid, uid, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.LOCK,
        module: LogModule.DESK,
        entityType: "Ad",
        entityUid: uid,
        before: { isLock: false, lockUserUid: null },
        after: { isLock: true, lockUserUid: user.uid },
      });

      res.status(200).json({ ok: true, data: ad });
    } catch (error) { next(error); }
  };

  unlock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const ad = await this._service.unlock(user.companyUid, uid, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UNLOCK,
        module: LogModule.DESK,
        entityType: "Ad",
        entityUid: uid,
        before: { isLock: true, lockUserUid: user.uid },
        after: { isLock: false, lockUserUid: null },
      });

      res.status(200).json({ ok: true, data: ad });
    } catch (error) { next(error); }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateAdSchema.parse(req.body);
      const ad = await this._service.update(user.companyUid, uid, dto, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.DESK,
        entityType: "Ad",
        entityUid: uid,
        after: { title: dto.title },
        metadata: { version: ad.version },
      });

      res.status(200).json({ ok: true, data: ad });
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
        module: LogModule.DESK,
        entityType: "Ad",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}