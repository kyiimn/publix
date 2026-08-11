import { Request, Response, NextFunction } from "express";
import { WeekPlanService } from "./week-plan.service";
import {
  createWeekPlanSchema,
  updateWeekPlanSchema,
  uidParamSchema,
  weekPlanListQuerySchema,
  copyWeekPlanSchema,
} from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class WeekPlanController {
  constructor(private readonly _service: WeekPlanService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = weekPlanListQuerySchema.parse(req.query);
      const { items, total } = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const entity = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = createWeekPlanSchema.parse(req.body);
      const entity = await this._service.create(companyUid, dto);
      res.status(201).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateWeekPlanSchema.parse(req.body);
      const entity = await this._service.update(companyUid, uid, dto);
      res.status(200).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(companyUid, uid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  copyToDay = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = copyWeekPlanSchema.parse(req.body);
      const result = await this._service.copyToDay(companyUid, dto);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}