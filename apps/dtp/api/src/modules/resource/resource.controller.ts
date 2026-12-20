import { Request, Response, NextFunction } from "express";
import { ResourceService } from "./resource.service";
import { resourceQuerySchema, uidParamSchema } from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { assertTitleRole } from "@/lib/edition-guard";

export class ResourceController {
  constructor(private readonly _service: ResourceService) {}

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
