import type { NextFunction, Request, Response } from "express";
import { uidParamSchema, workspaceDocumentQuerySchema } from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import type { WorkspaceService } from "./workspace.service";

export class WorkspaceController {
  constructor(private readonly _service: WorkspaceService) {}

  getTree = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      res.status(200).json({ ok: true, data: await this._service.getTree(user.companyUid, user) });
    } catch (error) {
      next(error);
    }
  };

  getEdition = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const data = await this._service.getEdition(user.companyUid, user, uid);
      res.status(200).json({ ok: true, data });
    } catch (error) {
      next(error);
    }
  };

  listDocuments = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = workspaceDocumentQuerySchema.parse(req.query);
      const data = await this._service.listDocuments(user.companyUid, user, query);
      res.status(200).json({ ok: true, data });
    } catch (error) {
      next(error);
    }
  };
}
