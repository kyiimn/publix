import { Request, Response, NextFunction } from "express";
import { SystemCompanyService } from "./company.service";
import { companyUidParamSchema, companyListQuerySchema, createCompanySchema, updateCompanySchema } from "@publix/dtp-dto";
import { logService } from "@/modules/log/log.service";
import { extractSystemActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";

export class SystemCompanyController {
  constructor(private readonly _service: SystemCompanyService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = companyListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(query);
      res.status(200).json({ ok: true, data: { items, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid } = companyUidParamSchema.parse(req.params);
      res.status(200).json({ ok: true, data: await this._service.getByUid(uid) });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = createCompanySchema.parse(req.body);
      const company = await this._service.create(dto);
      const actor = extractSystemActor(company.uid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.ADMIN,
        entityType: "Company",
        entityUid: company.uid,
        after: { name: dto.name },
      });
      res.status(201).json({ ok: true, data: company });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid } = companyUidParamSchema.parse(req.params);
      const dto = updateCompanySchema.parse(req.body);
      const company = await this._service.update(uid, dto);
      const actor = extractSystemActor(uid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.ADMIN,
        entityType: "Company",
        entityUid: uid,
        after: { name: dto.name },
      });
      res.status(200).json({ ok: true, data: company });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid } = companyUidParamSchema.parse(req.params);
      // The company delete cascades to dtp_log (company_uid FK ON DELETE CASCADE),
      // so writing a Company-scoped DELETE audit row after the company is gone
      // would violate dtp_log_company_uid_fkey. Company-scoped audit rows are
      // removed with the tenant by design; deletion is recorded by the service logger.
      await this._service.delete(uid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}
