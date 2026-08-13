import { Request, Response, NextFunction } from "express";
import { requireUser } from "@/lib/request-guards";
import { printControlListQuerySchema, assignOutputSchema, printControlPreviewQuerySchema, unpressPageSchema, unpressAdSchema } from "@paper-gen/dto";
import { SenderService } from "./sender.service";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@paper-gen/db";

export class SenderController {
  constructor(private readonly _service: SenderService) {}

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

  assignOutput = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = assignOutputSchema.parse(req.body);
      await this._service.assignOutput(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.ASSIGN_OUTPUT,
        module: LogModule.PRINT_CONTROL,
        entityType: "PrintControl",
        after: { outputInfoUid: dto.outputInfoUid, publishUid: dto.publishUid, planUid: dto.planUid, editionUid: dto.editionUid },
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

  unpressPage = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = unpressPageSchema.parse(req.body);
      await this._service.unpressPage(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_UNPRESS,
        module: LogModule.PRINT_CONTROL,
        entityType: "PageLayout",
        entityUid: dto.pageLayoutUid,
        before: { status: "PRESS" },
        after: { status: "EDIT" },
      });

      res.status(200).json({ ok: true, data: null });
    } catch (error) {
      next(error);
    }
  };

  unpressAd = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = unpressAdSchema.parse(req.body);
      await this._service.unpressAd(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CONTENT_UNPRESS,
        module: LogModule.PRINT_CONTROL,
        entityType: "PageLayoutAd",
        entityUid: dto.pageLayoutAdUid,
        before: { status: "PRESS" },
        after: { status: "EDIT" },
      });

      res.status(200).json({ ok: true, data: null });
    } catch (error) {
      next(error);
    }
  };
}