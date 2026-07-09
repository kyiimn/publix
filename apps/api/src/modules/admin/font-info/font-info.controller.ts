import { Request, Response, NextFunction } from "express";
import { FontInfoService } from "./font-info.service";
import { createFontInfoSchema, updateFontInfoSchema, uidParamSchema, fontInfoListQuerySchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";

export class FontInfoController {
  constructor(private readonly _service: FontInfoService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = fontInfoListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const fontInfo = await this._service.getByUid(companyUid, uid);
      res.status(200).json({ ok: true, data: fontInfo });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Create a font-info record.
   * Accepts either JSON body (metadata-only) or multipart form (with font file).
   */
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);

      // When multer processes a multipart request, text fields land in req.body
      // and the file is in req.file. We parse metadata from the text fields.
      const dto = createFontInfoSchema.parse(req.body);
      const file = req.file
        ? { buffer: req.file.buffer, originalName: req.file.originalname }
        : undefined;

      const fontInfo = await this._service.create(companyUid, dto, file);
      res.status(201).json({ ok: true, data: fontInfo });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Update a font-info record.
   * Accepts either JSON body (metadata-only) or multipart form (with font file).
   */
  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateFontInfoSchema.parse(req.body);
      const file = req.file
        ? { buffer: req.file.buffer, originalName: req.file.originalname }
        : undefined;

      const fontInfo = await this._service.update(companyUid, uid, dto, file);
      res.status(200).json({ ok: true, data: fontInfo });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      await this._service.delete(companyUid, uid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  /**
   * Download a font file by uid.
   * Returns the raw font file with appropriate Content-Type and Content-Disposition headers.
   */
  download = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);

      const fontInfo = await this._service.getByUid(companyUid, uid);
      const filePath = await this._service.getFilePath(companyUid, uid);

      // Determine content type from extension
      const ext = fontInfo.fileName.toLowerCase().endsWith(".otf") ? "font/otf" : "font/ttf";

      res.setHeader("Content-Type", ext);
      res.setHeader("Content-Disposition", `attachment; filename="${fontInfo.fileName}"`);
      res.sendFile(filePath);
    } catch (error) {
      next(error);
    }
  };
}