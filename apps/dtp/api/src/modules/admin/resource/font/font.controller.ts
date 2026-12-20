import { Request, Response, NextFunction } from "express";
import { FontService } from "./font.service";
import { createFontSchema, fontListQuerySchema, uidParamSchema, updateFontSchema } from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";

const coerceIsUse = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
};

const coerceFontBody = (raw: Record<string, unknown>): Record<string, unknown> => ({
  ...raw,
  sort: typeof raw.sort === "string" ? Number(raw.sort) : raw.sort,
  isUse: coerceIsUse(raw.isUse),
  description: raw.description === "" ? undefined : raw.description,
  titleUid: raw.titleUid === "" ? undefined : raw.titleUid,
});

export class FontController {
  constructor(private readonly _service: FontService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = fontListQuerySchema.parse(req.query);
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
      res.status(200).json({ ok: true, data: await this._service.getByUid(companyUid, uid) });
    } catch (error) {
      next(error);
    }
  };

  upload = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createFontSchema.parse(coerceFontBody(req.body as Record<string, unknown>));
      const file = req.file
        ? { buffer: req.file.buffer, originalName: req.file.originalname }
        : undefined;
      const font = await this._service.upload(user.companyUid, dto, file);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.ADMIN,
        entityType: "Font",
        entityUid: font.uid,
        after: { name: font.name, fileName: font.fileName, extension: font.extension },
      });
      res.status(201).json({ ok: true, data: font });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateFontSchema.parse(req.body);
      const font = await this._service.update(user.companyUid, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.ADMIN,
        entityType: "Font",
        entityUid: uid,
        after: { name: dto.name, sort: dto.sort, isUse: dto.isUse },
      });
      res.status(200).json({ ok: true, data: font });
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
        entityType: "Font",
        entityUid: uid,
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}
