import { Request, Response, NextFunction } from "express";
import { HolidayService } from "./holiday.service";
import { createHolidaySchema, updateHolidaySchema, uidParamSchema, holidayListQuerySchema, batchCreateByPublicHolidaySchema, deleteAllHolidayQuerySchema, publicHolidayListQuerySchema } from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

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
      const user = requireUser(req);
      const dto = createHolidaySchema.parse(req.body);
      const entity = await this._service.create(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.ADMIN,
        entityType: "Holiday",
        entityUid: (entity as unknown as { uid: string }).uid,
        after: { name: dto.name },
      });

      res.status(201).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateHolidaySchema.parse(req.body);
      const entity = await this._service.update(user.companyUid, uid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.ADMIN,
        entityType: "Holiday",
        entityUid: uid,
        after: { name: dto.name },
      });

      res.status(200).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(user.companyUid, uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.ADMIN,
        entityType: "Holiday",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  batchCreateByPublicHoliday = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = batchCreateByPublicHolidaySchema.parse(req.body);
      const result = await this._service.batchCreateByPublicHoliday(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.BATCH_CREATE,
        module: LogModule.ADMIN,
        entityType: "Holiday",
        after: { mediaUid: dto.mediaUid, year: dto.year, count: dto.holidays.length },
      });

      res.status(201).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  deleteAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = deleteAllHolidayQuerySchema.parse(req.query);
      const result = await this._service.deleteAllByQuery(user.companyUid, query);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.BATCH_DELETE,
        module: LogModule.ADMIN,
        entityType: "Holiday",
        after: { mediaUid: query.mediaUid, year: query.year },
      });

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