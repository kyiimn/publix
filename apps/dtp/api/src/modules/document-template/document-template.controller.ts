import { Request, Response, NextFunction } from "express";
import {
  createDocumentTemplateSchema,
  documentTemplateListQuerySchema,
  editorSessionSchema,
  replaceDocumentTemplateContentSchema,
  uidParamSchema,
  updateDocumentTemplateSchema,
} from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { parseOrNext } from "@/lib/parse-or-next";
import { DocumentTemplateService } from "./document-template.service";

export class DocumentTemplateController {
  constructor(private readonly _service: DocumentTemplateService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = parseOrNext(
        documentTemplateListQuerySchema.safeParse(req.query),
        next,
      );
      if (query === null) return;
      const { items, total, page, limit } = await this._service.list(
        user.companyUid,
        user,
        query,
      );
      res
        .status(200)
        .json({ ok: true, data: { items, total, ...(page !== undefined && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const params = parseOrNext(uidParamSchema.safeParse(req.params), next);
      if (params === null) return;
      res.status(200).json({
        ok: true,
        data: await this._service.getByUid(user.companyUid, user, params.uid),
      });
    } catch (error) {
      next(error);
    }
  };

  getContent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const params = parseOrNext(uidParamSchema.safeParse(req.params), next);
      if (params === null) return;
      res.status(200).json({
        ok: true,
        data: await this._service.getContent(user.companyUid, user, params.uid),
      });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = parseOrNext(createDocumentTemplateSchema.safeParse(req.body), next);
      if (dto === null) return;
      res.status(201).json({
        ok: true,
        data: await this._service.create(user.companyUid, user, dto),
      });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const params = parseOrNext(uidParamSchema.safeParse(req.params), next);
      if (params === null) return;
      const dto = parseOrNext(updateDocumentTemplateSchema.safeParse(req.body), next);
      if (dto === null) return;
      res.status(200).json({
        ok: true,
        data: await this._service.update(user.companyUid, user, params.uid, dto),
      });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const params = parseOrNext(uidParamSchema.safeParse(req.params), next);
      if (params === null) return;
      await this._service.delete(user.companyUid, user, params.uid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  replaceContent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const params = parseOrNext(uidParamSchema.safeParse(req.params), next);
      if (params === null) return;
      const dto = parseOrNext(
        replaceDocumentTemplateContentSchema.safeParse(req.body),
        next,
      );
      if (dto === null) return;
      res.status(200).json({
        ok: true,
        data: await this._service.replaceContent(user.companyUid, user, params.uid, dto),
      });
    } catch (error) {
      next(error);
    }
  };

  lock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const params = parseOrNext(uidParamSchema.safeParse(req.params), next);
      if (params === null) return;
      const session = parseOrNext(editorSessionSchema.safeParse(req.body), next);
      if (session === null) return;
      res.status(200).json({
        ok: true,
        data: await this._service.lock(user.companyUid, user, params.uid, session.sessionId),
      });
    } catch (error) {
      next(error);
    }
  };

  heartbeat = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const params = parseOrNext(uidParamSchema.safeParse(req.params), next);
      if (params === null) return;
      const session = parseOrNext(editorSessionSchema.safeParse(req.body), next);
      if (session === null) return;
      res.status(200).json({
        ok: true,
        data: await this._service.heartbeat(user.companyUid, user, params.uid, session.sessionId),
      });
    } catch (error) {
      next(error);
    }
  };

  unlock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const params = parseOrNext(uidParamSchema.safeParse(req.params), next);
      if (params === null) return;
      const session = parseOrNext(editorSessionSchema.safeParse(req.body), next);
      if (session === null) return;
      await this._service.unlock(user.companyUid, user, params.uid, session.sessionId);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}
