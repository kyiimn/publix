import { Request, Response, NextFunction } from "express";
import { DailyPlanService } from "./daily-plan.service";
import {
  createDailyPlanSchema,
  updateDailyPlanSchema,
  uidParamSchema,
  dailyPlanListQuerySchema,
  nextPubDateQuerySchema,
  generateDailySchema,
} from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class DailyPlanController {
  constructor(private readonly _service: DailyPlanService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = dailyPlanListQuerySchema.parse(req.query);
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
      const dto = createDailyPlanSchema.parse(req.body);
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
      const dto = updateDailyPlanSchema.parse(req.body);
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

  getPublishByDate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = dailyPlanListQuerySchema.parse(req.query);
      const result = await this._service.getPublishByDate(companyUid, query);
      if (!result) {
        res.status(404).json({ ok: false, message: "해당 게재일의 Publish가 없습니다.", code: "PUBLISH_NOT_FOUND" });
        return;
      }
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  getNextPubDate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = nextPubDateQuerySchema.parse(req.query);
      const result = await this._service.getNextPubDate(companyUid, query);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  generateDaily = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = generateDailySchema.parse(req.body);
      const result = await this._service.generateDaily(companyUid, dto);
      res.status(201).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}