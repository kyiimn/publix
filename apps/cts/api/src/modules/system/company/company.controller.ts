import { Request, Response, NextFunction } from "express";
import { CompanyService } from "./company.service";
import { createCompanySchema, updateCompanySchema, companyUidParamSchema, companyListQuerySchema } from "@publix/cts-dto";
import type { CompanyResponse } from "@publix/cts-dto";
import type { CompanyEntity } from "./company.types";
import { logService } from "@/modules/log/log.service";
import { extractSystemActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

/**
 * Format a CompanyEntity (with nested role) into a flat API response.
 * @param entity - Company entity from service layer
 * @returns Formatted response object
 */
const formatCompany = (entity: CompanyEntity): CompanyResponse => ({
  uid: entity.uid,
  name: entity.name,
  isUse: entity.isUse,
  userLimit: entity.userLimit,
  mediaLimit: entity.mediaLimit,
  pageLimit: entity.pageLimit,
  retentionDays: entity.retentionDays,
  storageLimit: entity.storageLimit,
  mcpLimit: entity.mcpLimit,
  createdAt: entity.createdAt.toISOString(),
  updatedAt: entity.updatedAt.toISOString(),
});

export class CompanyController {
  constructor(private readonly _service: CompanyService) {}

  /**
   * GET /system/company — List all companies with their roles.
   * @param _req - Express request (unused)
   * @param res - Express response
   * @param next - Express next middleware
   */
  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = companyListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(query);
      const formatted = items.map(formatCompany);
      res.status(200).json({ ok: true, data: { items: formatted, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /system/company/:uid — Get a single company by UID.
   * @param req - Express request with uid param
   * @param res - Express response
   * @param next - Express next middleware
   */
  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid } = companyUidParamSchema.parse(req.params);
      const company = await this._service.getByUid(uid);
      res.status(200).json({ ok: true, data: formatCompany(company) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /system/company — Create a new company with role.
   * @param req - Express request with create body
   * @param res - Express response
   * @param next - Express next middleware
   */
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = createCompanySchema.parse(req.body);
      const company = await this._service.create(dto);

      const actor = extractSystemActor(company.uid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.SYSTEM,
        entityType: "CompanyInfo",
        entityUid: company.uid,
        after: { name: dto.name },
      });

      res.status(201).json({ ok: true, data: formatCompany(company) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /system/company/:uid — Update a company and/or its role.
   * @param req - Express request with uid param and update body
   * @param res - Express response
   * @param next - Express next middleware
   */
  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid } = companyUidParamSchema.parse(req.params);
      const dto = updateCompanySchema.parse(req.body);
      const company = await this._service.update(uid, dto);

      const actor = extractSystemActor(uid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.SYSTEM,
        entityType: "CompanyInfo",
        entityUid: uid,
        after: { name: dto.name },
      });

      res.status(200).json({ ok: true, data: formatCompany(company) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /system/company/:uid — Delete a company (and its role via cascade).
   * @param req - Express request with uid param
   * @param res - Express response
   * @param next - Express next middleware
   */
  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { uid } = companyUidParamSchema.parse(req.params);
      await this._service.delete(uid);

      const actor = extractSystemActor(uid, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.SYSTEM,
        entityType: "CompanyInfo",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}