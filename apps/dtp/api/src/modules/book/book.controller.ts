import { Request, Response, NextFunction } from "express";
import { LogAction, LogModule } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import {
  AddBookDocumentSchema,
  BatchUpdateBookDocumentsSchema,
  BookDocumentParamSchema,
  BookListQuerySchema,
  CreateBookSchema,
  EnqueueBookPdfSchema,
  MarkNumberingRefreshedSchema,
  PackageBookSchema,
  ReorderBookDocumentsSchema,
  UpdateBookDocumentSchema,
  UpdateBookSchema,
  uidParamSchema,
} from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { BookService } from "./book.service";
import { BookBatchConflictError } from "./book.types";

export class BookController {
  constructor(private readonly _service: BookService) {}

  private handleError = (error: unknown, res: Response, next: NextFunction): void => {
    if (error instanceof BookBatchConflictError) {
      res.status(409).json({
        ok: false,
        message: error.message,
        code: ErrorCode.BOOK_BATCH_CONFLICT,
        conflicts: error.conflicts,
      });
      return;
    }
    next(error);
  };

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = BookListQuerySchema.parse(req.query);
      const result = await this._service.list(user.companyUid, user, query);
      res.status(200).json({ ok: true, data: result });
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

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = CreateBookSchema.parse(req.body);
      const book = await this._service.create(user.companyUid, user, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.BOOK,
        entityType: "Book",
        entityUid: book.uid,
        after: { name: book.name, editionUid: book.editionUid },
      });
      res.status(201).json({ ok: true, data: book });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = UpdateBookSchema.parse(req.body);
      const book = await this._service.update(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.BOOK,
        entityType: "Book",
        entityUid: uid,
        after: { name: book.name, version: book.version },
      });
      res.status(200).json({ ok: true, data: book });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(user.companyUid, user, uid);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.BOOK,
        entityType: "Book",
        entityUid: uid,
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  addDocument = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = AddBookDocumentSchema.parse(req.body);
      const item = await this._service.addDocument(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.BOOK,
        entityType: "BookDocument",
        entityUid: item.documentUid,
        after: { bookUid: uid, documentUid: item.documentUid, sortOrder: item.sortOrder },
      });
      res.status(201).json({ ok: true, data: item });
    } catch (error) {
      next(error);
    }
  };

  reorder = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = ReorderBookDocumentsSchema.parse(req.body);
      const book = await this._service.reorder(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.BOOK,
        entityType: "Book",
        entityUid: uid,
        metadata: { orderedDocUids: dto.orderedDocUids },
      });
      res.status(200).json({ ok: true, data: book });
    } catch (error) {
      next(error);
    }
  };

  markNumberingRefreshed = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = MarkNumberingRefreshedSchema.parse(req.body);
      const book = await this._service.markNumberingRefreshed(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.BOOK,
        entityType: "Book",
        entityUid: uid,
        metadata: { numberingRefreshedDocuments: dto.documents },
      });
      res.status(200).json({ ok: true, data: book });
    } catch (error) {
      next(error);
    }
  };

  updateDocument = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid, docUid } = BookDocumentParamSchema.parse(req.params);
      const dto = UpdateBookDocumentSchema.parse(req.body);
      const item = await this._service.updateDocument(user.companyUid, user, uid, docUid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.BOOK,
        entityType: "BookDocument",
        entityUid: docUid,
        after: {
          bookUid: uid,
          documentUid: docUid,
          ...(item.cachedListSeeds !== undefined && { cachedListSeeds: item.cachedListSeeds }),
          ...(item.cachedNoteSeeds !== undefined && { cachedNoteSeeds: item.cachedNoteSeeds }),
        },
      });
      res.status(200).json({ ok: true, data: item });
    } catch (error) {
      next(error);
    }
  };

  deleteDocument = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid, docUid } = BookDocumentParamSchema.parse(req.params);
      await this._service.deleteDocument(user.companyUid, user, uid, docUid);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.BOOK,
        entityType: "BookDocument",
        entityUid: docUid,
        metadata: { bookUid: uid },
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  batchUpdate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = BatchUpdateBookDocumentsSchema.parse(req.body);
      const result = await this._service.batchUpdate(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.BOOK,
        entityType: "Book",
        entityUid: uid,
        metadata: { documents: result.documents },
      });
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      this.handleError(error, res, next);
    }
  };

  packageBook = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = PackageBookSchema.parse(req.body ?? {});
      const result = await this._service.packageBook(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.EXPORT,
        module: LogModule.OUTPUT,
        entityType: "OutputJob",
        entityUid: result.jobUid,
        after: {
          bookUid: uid,
          status: result.status,
          targetType: "BOOK_PACKAGE",
          ...(dto.documentUids !== undefined && { documentUids: dto.documentUids }),
        },
      });
      res.status(202).json({ ok: true, data: result });
    } catch (error) {
      this.handleError(error, res, next);
    }
  };

  exportPdf = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = EnqueueBookPdfSchema.parse(req.body ?? {});
      const serviceResult = await this._service.exportPdf(user.companyUid, user, uid, dto);
      const { resolvedPresetUid, ...result } = serviceResult;
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.EXPORT,
        module: LogModule.OUTPUT,
        entityType: "OutputJob",
        entityUid: result.jobUid,
        after: {
          bookUid: uid,
          status: result.status,
          ...(resolvedPresetUid !== null && { resolvedPresetUid }),
          ...(dto.documentUids !== undefined && { documentUids: dto.documentUids }),
        },
      });
      res.status(202).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}
