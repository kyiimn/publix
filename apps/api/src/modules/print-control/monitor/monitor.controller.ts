import { Request, Response, NextFunction } from "express";
import { requireUser } from "@/lib/request-guards";
import { printControlListQuerySchema, printControlPreviewQuerySchema, proofPrintMonitorQuerySchema, uidParamSchema } from "@paper-gen/dto";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@paper-gen/db";
import { MonitorService } from "./monitor.service";

export class MonitorController {
  constructor(private readonly _service: MonitorService) {}

  getList = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = printControlListQuerySchema.parse(req.query);
      const { items } = await this._service.getList(companyUid, query);
      res.status(200).json({ ok: true, data: { items } });
    } catch (error) {
      next(error);
    }
  };

  getProofPrintList = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = proofPrintMonitorQuerySchema.parse(req.query);
      const { items, total } = await this._service.getProofPrintList(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total } });
    } catch (error) {
      next(error);
    }
  };

  retryProofPrint = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.retryProofPrint(user.companyUid, uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.PRINT_CONTROL,
        entityType: "ProofPrintControl",
        entityUid: uid,
        after: { status: "INIT" },
      });

      res.status(200).json({ ok: true, data: null });
    } catch (error) {
      next(error);
    }
  };

  getPreview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = printControlPreviewQuerySchema.parse(req.query);
      const documentData = await this._service.getPreview(companyUid, query);
      res.status(200).json({ ok: true, data: documentData });
    } catch (error) {
      next(error);
    }
  };
}