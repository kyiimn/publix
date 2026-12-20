import { Request, Response, NextFunction } from "express";
import { OutputJobService } from "./output-job.service";
import { outputJobListQuerySchema, uidParamSchema } from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";

export class OutputJobController {
  constructor(private readonly _service: OutputJobService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = outputJobListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.list(user.companyUid, user, query);
      res.status(200).json({ ok: true, data: { items, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      res.status(200).json({ ok: true, data: await this._service.getByUid(user.companyUid, user, uid) });
    } catch (error) {
      next(error);
    }
  };

  download = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const { filePath, filename } = await this._service.download(user.companyUid, user, uid);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.status(200).sendFile(filePath, (err) => {
        if (err && !res.headersSent) next(err);
      });
    } catch (error) {
      next(error);
    }
  };

  cancel = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const job = await this._service.cancel(user.companyUid, user, uid);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CANCEL,
        module: LogModule.OUTPUT,
        entityType: "OutputJob",
        entityUid: uid,
        after: { status: job.status },
      });
      res.status(200).json({ ok: true, data: job });
    } catch (error) {
      next(error);
    }
  };
}
