import { Request, Response, NextFunction } from "express";
import { WizardService } from "./wizard.service";
import { upsertWizardStateSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class WizardController {
  constructor(private readonly _service: WizardService) {}

  getState = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const state = await this._service.getState(companyUid);
      res.status(200).json({ ok: true, data: state });
    } catch (error) {
      next(error);
    }
  };

  upsertState = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = upsertWizardStateSchema.parse(req.body);
      const state = await this._service.upsertState(companyUid, dto);
      res.status(200).json({ ok: true, data: state });
    } catch (error) {
      next(error);
    }
  };

  deleteState = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      await this._service.deleteState(companyUid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  getProgress = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const progress = await this._service.getProgress(companyUid);
      res.status(200).json({ ok: true, data: progress });
    } catch (error) {
      next(error);
    }
  };
}