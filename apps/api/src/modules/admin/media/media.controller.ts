import { Request, Response, NextFunction } from "express";
import { MediaService } from "./media.service";
import { createMediaSchema, updateMediaSchema, mediaListQuerySchema } from "@paper-gen/dto";
import { requireUser, requireScopeMedia } from "@/lib/request-guards";

const formatScopeMedia = (media: { company: { name: string }; [k: string]: unknown }) => {
  const { company, ...rest } = media;
  return { ...rest, companyName: company.name };
};

export class MediaController {
  constructor(private readonly _service: MediaService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = mediaListQuerySchema.parse(req.query);
      const { items, total, page, limit } = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total, ...(page && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const media = requireScopeMedia(req);
      res.status(200).json({ ok: true, data: formatScopeMedia(media) });
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const dto = createMediaSchema.parse(req.body);
      const media = await this._service.create(companyUid, dto);
      res.status(201).json({ ok: true, data: media });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid: mediaUid } = requireScopeMedia(req);
      const dto = updateMediaSchema.parse(req.body);
      const media = await this._service.update(companyUid, mediaUid, dto);
      res.status(200).json({ ok: true, data: media });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid: mediaUid } = requireScopeMedia(req);
      await this._service.delete(companyUid, mediaUid);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}