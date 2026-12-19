import { Request, Response, NextFunction } from "express";
import { AdminCompanyService } from "./company.service";
import { updateCompanySchema, updateCompanyLimitSchema } from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";

export class AdminCompanyController {
  constructor(private readonly _service: AdminCompanyService) {}

  get = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      res.status(200).json({ ok: true, data: await this._service.get(companyUid) });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = updateCompanySchema.parse(req.body);
      const company = await this._service.update(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.ADMIN,
        entityType: "Company",
        entityUid: user.companyUid,
        after: company,
      });
      res.status(200).json({ ok: true, data: company });
    } catch (error) {
      next(error);
    }
  };

  getLimits = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      res.status(200).json({ ok: true, data: await this._service.getLimits(companyUid) });
    } catch (error) {
      next(error);
    }
  };

  updateLimits = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = updateCompanyLimitSchema.parse(req.body);
      const limit = await this._service.updateLimits(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.ADMIN,
        entityType: "CompanyLimit",
        entityUid: limit.uid,
        after: limit,
      });
      res.status(200).json({ ok: true, data: limit });
    } catch (error) {
      next(error);
    }
  };
}
