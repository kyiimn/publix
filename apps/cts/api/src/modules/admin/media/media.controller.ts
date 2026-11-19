import { Request, Response, NextFunction } from "express";
import { MediaService } from "./media.service";
import { createMediaSchema, updateMediaSchema, mediaListQuerySchema, uidParamSchema } from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

export class MediaController {
  constructor(private readonly _service: MediaService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = mediaListQuerySchema.parse(req.query);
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
      const media = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: media });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createMediaSchema.parse(req.body);
      const media = await this._service.create(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.ADMIN,
        entityType: "MediaInfo",
        entityUid: (media as unknown as { uid: string }).uid,
        after: { name: dto.name, mediaId: dto.mediaId },
      });

      res.status(201).json({ ok: true, data: media });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateMediaSchema.parse(req.body);
      const media = await this._service.update(user.companyUid, uid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.ADMIN,
        entityType: "MediaInfo",
        entityUid: uid,
        after: { name: dto.name },
      });

      res.status(200).json({ ok: true, data: media });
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
        module: LogModule.ADMIN,
        entityType: "MediaInfo",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}