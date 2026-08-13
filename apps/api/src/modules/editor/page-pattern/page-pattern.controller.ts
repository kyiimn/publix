import { Request, Response, NextFunction } from "express";
import { PagePatternService } from "./page-pattern.service";
import {
  createPagePatternSchema,
  updatePagePatternSchema,
  pagePatternListQuerySchema,
  uidParamSchema,
} from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@paper-gen/db";

/**
 * Editor-scoped PagePattern controller.
 * `companyUid` and `userUid` come from the authenticated user (JWT).
 */
export class PagePatternController {
  constructor(private readonly _service: PagePatternService) {}

  /**
   * GET /editor/page-pattern — List page patterns.
   * @param req - Express request with authenticated user and list query
   * @param res - Express response
   * @param next - Express next middleware
   * @returns void
   */
  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = pagePatternListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /editor/page-pattern/:uid — Get a single page pattern with documentData.
   * @param req - Express request with authenticated user and uid param
   * @param res - Express response
   * @param next - Express next middleware
   * @returns void
   */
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

  /**
   * POST /editor/page-pattern — Create a new page pattern.
   * @param req - Express request with authenticated user and create body
   * @param res - Express response
   * @param next - Express next middleware
   * @returns void
   */
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createPagePatternSchema.parse(req.body);
      const entity = await this._service.create(user.companyUid, user.uid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.EDITOR,
        entityType: "PagePattern",
        entityUid: entity.uid,
        after: { title: dto.title, type: dto.type },
      });

      res.status(201).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /editor/page-pattern/:uid — Update a page pattern.
   * @param req - Express request with authenticated user, uid param, and update body
   * @param res - Express response
   * @param next - Express next middleware
   * @returns void
   */
  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updatePagePatternSchema.parse(req.body);
      const entity = await this._service.update(user.companyUid, user.uid, uid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.EDITOR,
        entityType: "PagePattern",
        entityUid: uid,
        after: { title: dto.title },
      });

      res.status(200).json({ ok: true, data: entity });
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /editor/page-pattern/:uid — Delete a page pattern and its storage file.
   * @param req - Express request with authenticated user and uid param
   * @param res - Express response
   * @param next - Express next middleware
   * @returns void
   */
  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(user.companyUid, uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.EDITOR,
        entityType: "PagePattern",
        entityUid: uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}