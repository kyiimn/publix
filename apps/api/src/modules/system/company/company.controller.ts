import { Request, Response, NextFunction } from "express";
import { CompanyService } from "./company.service";
import { createCompanySchema, updateCompanySchema, companyUidParamSchema, companyListQuerySchema } from "@paper-gen/dto";
import type { CompanyEntity } from "./company.types";

/**
 * Format a CompanyEntity (with nested role) into a flat API response.
 * @param entity - Company entity from service layer
 * @returns Formatted response object
 */
const formatCompany = (entity: CompanyEntity) => ({
  uid: entity.uid,
  name: entity.name,
  isUse: entity.role.isUse,
  role: {
    userLimit: entity.role.userLimit,
    mediaLimit: entity.role.mediaLimit,
    pageLimit: entity.role.pageLimit,
    isUse: entity.role.isUse,
  },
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
      const { items, total } = await this._service.getAll(query);
      const formatted = items.map(formatCompany);
      res.status(200).json({ ok: true, data: { items: formatted, total, page: query.page, limit: query.limit } });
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
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}