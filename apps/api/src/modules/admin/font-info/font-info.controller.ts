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
   * Accepts multipart form data with a font file.
   * Multer parses text fields as strings — we coerce them before Zod validation.
   */
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);

      // Multer sends all text fields as strings; coerce to the types Zod expects.
      const raw = req.body as Record<string, unknown>;
      const coerced = {
        ...raw,
        sort: typeof raw.sort === "string" ? Number(raw.sort) : raw.sort,
        isUse: typeof raw.isUse === "string" ? raw.isUse === "true" : raw.isUse,
        fileSize: typeof raw.fileSize === "string" ? Number(raw.fileSize) : raw.fileSize,
      };

      const dto = createFontInfoSchema.parse(coerced);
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
   * Only metadata fields are updatable — font files cannot be replaced.
   */
  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = updateFontInfoSchema.parse(req.body);

      const fontInfo = await this._service.update(companyUid, uid, dto);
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

      const ext = fontInfo.extension.toLowerCase() === "otf" ? "font/otf" : "font/ttf";

      res.setHeader("Content-Type", ext);
      res.setHeader("Content-Disposition", `attachment; filename="${fontInfo.fileName}"`);
      res.sendFile(filePath);
    } catch (error) {
      next(error);
    }
  };
}