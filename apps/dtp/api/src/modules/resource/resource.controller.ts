import { Request, Response, NextFunction } from "express";
import { ResourceService } from "./resource.service";
import {
  outputPresetListQuerySchema,
  resourceQuerySchema,
  uidParamSchema,
} from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { assertTitleRole } from "@/lib/edition-guard";
import { OutputPresetService } from "@/modules/admin/resource/output-preset/output-preset.service";

export class ResourceController {
  constructor(
    private readonly _service: ResourceService,
    private readonly _outputPresetService: OutputPresetService = new OutputPresetService(),
  ) {}

  listOutputPresets = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = outputPresetListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._outputPresetService.getAll(
        companyUid,
        query,
      );
      res
        .status(200)
        .json({ ok: true, data: { items, total, ...(page !== undefined && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  get = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = resourceQuerySchema.parse(req.query);
      if (query.titleUid !== undefined) {
        await assertTitleRole(user, query.titleUid, "VIEWER");
      }
      const bundle = await this._service.getBundle(user.companyUid, query.titleUid);
      res.status(200).json({ ok: true, data: bundle });
    } catch (error) {
      next(error);
    }
  };

  downloadFont = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const { buffer, contentType } = await this._service.readFontFile(user.companyUid, user, uid);
      res.setHeader("Content-Type", contentType);
      res.status(200).send(buffer);
    } catch (error) {
      next(error);
    }
  };
}
