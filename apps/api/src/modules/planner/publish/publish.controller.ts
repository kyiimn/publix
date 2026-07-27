import { Request, Response, NextFunction } from "express";
import { PublishService } from "./publish.service";
import {
  uidParamSchema,
  publishListQuerySchema,
  nextPubDateQuerySchema,
  generateDailySchema,
} from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class PublishController {
  constructor(private readonly _service: PublishService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = publishListQuerySchema.parse(req.query);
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