import { Request, Response, NextFunction } from "express";
import { ArticleService } from "./article.service";
import { createArticleSchema, updateArticleSchema, uidParamSchema, articleListQuerySchema } from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

export class ArticleController {
  constructor(private readonly _service: ArticleService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = articleListQuerySchema.parse(req.query);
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
      const article = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: article });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createArticleSchema.parse(req.body);
      const article = await this._service.create(user.companyUid, dto, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.DESK,
        entityType: "Article",
        entityUid: article.uid,
        after: { title: dto.title, mediaUid: dto.mediaUid, pubDate: dto.pubDate },
      });

      res.status(201).json({ ok: true, data: article });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateArticleSchema.parse(req.body);
      const article = await this._service.update(user.companyUid, uid, dto, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.DESK,
        entityType: "Article",
        entityUid: uid,
        after: { title: dto.title },
        metadata: { version: article.version },
      });

      res.status(200).json({ ok: true, data: article });
    } catch (error) {
      next(error);
    }
  };

  lock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const article = await this._service.lock(user.companyUid, uid, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.LOCK,
        module: LogModule.DESK,
        entityType: "Article",
        entityUid: uid,
        before: { isLock: false, lockUserUid: null },
        after: { isLock: true, lockUserUid: user.uid },
      });

      res.status(200).json({ ok: true, data: article });
    } catch (error) { next(error); }
  };

  unlock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const article = await this._service.unlock(user.companyUid, uid, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UNLOCK,
        module: LogModule.DESK,
        entityType: "Article",
        entityUid: uid,
        before: { isLock: true, lockUserUid: user.uid },
        after: { isLock: false, lockUserUid: null },
      });

      res.status(200).json({ ok: true, data: article });
    } catch (error) { next(error); }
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
        entityType: "Article",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}