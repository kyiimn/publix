import { Request, Response, NextFunction } from "express";
import { requireUser } from "@/lib/request-guards";
import { printControlListQuerySchema, assignOutputSchema, printControlPreviewQuerySchema, unpressPageSchema, unpressAdSchema } from "@paper-gen/dto";
import { PrintControlService } from "./print-control.service";

export class PrintControlController {
  constructor(private readonly _service: PrintControlService) {}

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
      const { companyUid } = requireUser(req);
      const dto = assignOutputSchema.parse(req.body);
      const result = await this._service.assignOutput(companyUid, dto);
      res.status(200).json({ ok: true, data: result });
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
      const { companyUid } = requireUser(req);
      const dto = unpressPageSchema.parse(req.body);
      const result = await this._service.unpressPage(companyUid, dto);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  unpressAd = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = unpressAdSchema.parse(req.body);
      const result = await this._service.unpressAd(companyUid, dto);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}