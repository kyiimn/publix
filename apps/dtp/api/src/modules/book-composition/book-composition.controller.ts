import { Request, Response, NextFunction } from "express";
import {
  bookCompositionListQuerySchema,
  createBookCompositionSchema,
  replaceBookCompositionItemsSchema,
  uidParamSchema,
  updateBookCompositionSchema,
} from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { parseOrNext } from "@/lib/parse-or-next";
import { BookCompositionService } from "./book-composition.service";

export class BookCompositionController {
  constructor(private readonly _service: BookCompositionService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = parseOrNext(
        bookCompositionListQuerySchema.safeParse(req.query),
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

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = parseOrNext(createBookCompositionSchema.safeParse(req.body), next);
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
      const dto = parseOrNext(updateBookCompositionSchema.safeParse(req.body), next);
      if (dto === null) return;
      res.status(200).json({
        ok: true,
        data: await this._service.update(user.companyUid, user, params.uid, dto),
      });
    } catch (error) {
      next(error);
    }
  };

  replaceItems = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const params = parseOrNext(uidParamSchema.safeParse(req.params), next);
      if (params === null) return;
      const dto = parseOrNext(
        replaceBookCompositionItemsSchema.safeParse(req.body),
        next,
      );
      if (dto === null) return;
      res.status(200).json({
        ok: true,
        data: await this._service.replaceItems(user.companyUid, user, params.uid, dto),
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
}
