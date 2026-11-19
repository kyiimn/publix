import { Request, Response, NextFunction } from "express";
import { HolidayService } from "../../admin/holiday/holiday.service";
import { createHolidaySchema, updateHolidaySchema, uidParamSchema, holidayListQuerySchema, batchCreateByPublicHolidaySchema, deleteAllHolidayQuerySchema, publicHolidayListQuerySchema } from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";

export class HolidayController {
  constructor(private readonly _service: HolidayService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = holidayListQuerySchema.parse(req.query);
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
      const entity = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = createHolidaySchema.parse(req.body);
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
      const dto = updateHolidaySchema.parse(req.body);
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

  batchCreateByPublicHoliday = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = batchCreateByPublicHolidaySchema.parse(req.body);
      const result = await this._service.batchCreateByPublicHoliday(companyUid, dto);
      res.status(201).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  deleteAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = deleteAllHolidayQuerySchema.parse(req.query);
      const result = await this._service.deleteAllByQuery(companyUid, query);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  getPublicHolidayList = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = publicHolidayListQuerySchema.parse(req.query);
      const items = this._service.getPublicHolidayList(query.year);
      res.status(200).json({ ok: true, data: items });
    } catch (error) {
      next(error);
    }
  };
}