import { Request, Response, NextFunction } from "express";
import { DocumentService } from "./document.service";
import {
  contentPutSchema,
  createDocumentExportSchema,
  createDocumentSchema,
  documentListQuerySchema,
  editorSessionSchema,
  uidParamSchema,
  updateDocumentSchema,
} from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";

const MAX_FORCE_UNLOCK_REASON_LENGTH = 500;

export class DocumentController {
  constructor(private readonly _service: DocumentService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = documentListQuerySchema.parse(req.query);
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
      const dto = createDocumentSchema.parse(req.body);
      const doc = await this._service.create(user.companyUid, user, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.DOCUMENT,
        entityType: "Document",
        entityUid: doc.uid,
        after: { title: doc.title, editionUid: doc.editionUid },
      });
      res.status(201).json({ ok: true, data: doc });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateDocumentSchema.parse(req.body);
      const doc = await this._service.update(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.DOCUMENT,
        entityType: "Document",
        entityUid: uid,
        after: {
          ...(dto.title !== undefined && { title: dto.title }),
          ...(dto.assignedUserUid !== undefined && {
            assignedUserUid: dto.assignedUserUid,
          }),
        },
      });
      res.status(200).json({ ok: true, data: doc });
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
        module: LogModule.DOCUMENT,
        entityType: "Document",
        entityUid: uid,
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  getContent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      res.status(200).json({ ok: true, data: await this._service.getContent(user.companyUid, user, uid) });
    } catch (error) {
      next(error);
    }
  };

  putContent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = contentPutSchema.parse(req.body);
      const result = await this._service.putContent(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.DOCUMENT,
        entityType: "Document",
        entityUid: uid,
        after: { version: result.version },
      });
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  lock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const { sessionId } = editorSessionSchema.parse(req.body);
      const result = await this._service.lock(user.companyUid, user, uid, sessionId);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.LOCK,
        module: LogModule.DOCUMENT,
        entityType: "Document",
        entityUid: uid,
        after: { isLock: true, lockUserUid: user.uid, lockExpiresAt: result.lockExpiresAt },
      });
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  heartbeat = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const { sessionId } = editorSessionSchema.parse(req.body);
      res.status(200).json({
        ok: true,
        data: await this._service.heartbeat(user.companyUid, user, uid, sessionId),
      });
    } catch (error) {
      next(error);
    }
  };

  unlock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const force = req.query.force === "true";
      const sessionId = force ? undefined : editorSessionSchema.parse(req.body).sessionId;
      const rawReason = typeof req.query.reason === "string" ? req.query.reason : undefined;
      const reason =
        rawReason !== undefined ? rawReason.slice(0, MAX_FORCE_UNLOCK_REASON_LENGTH) : undefined;
      const before = await this._service.unlock(user.companyUid, user, uid, force, sessionId);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: force ? LogAction.FORCE_UNLOCK : LogAction.UNLOCK,
        module: LogModule.DOCUMENT,
        entityType: "Document",
        entityUid: uid,
        before: { isLock: before.wasLocked, lockUserUid: before.lockUserUid },
        after: { isLock: false, lockUserUid: null },
        ...(force && { metadata: { reason } }),
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  exportPdf = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = createDocumentExportSchema.parse(req.body ?? {});
      const serviceResult = await this._service.exportPdf(user.companyUid, user, uid, dto);
      const { resolvedPresetUid, ...result } = serviceResult;
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.EXPORT,
        module: LogModule.OUTPUT,
        entityType: "OutputJob",
        entityUid: result.jobUid,
        after: {
          documentUid: uid,
          status: result.status,
          ...(resolvedPresetUid !== null && { resolvedPresetUid }),
        },
      });
      res.status(202).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}
