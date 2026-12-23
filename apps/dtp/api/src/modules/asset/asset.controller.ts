import { Request, Response, NextFunction } from "express";
import { AssetService } from "./asset.service";
import {
  assetListQuerySchema,
  assetMetadataSchema,
  assetVersionParamSchema,
  assetVersionUploadSchema,
  uidParamSchema,
} from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";

const parseTags = (raw: unknown): string[] => {
  if (Array.isArray(raw)) return raw.filter((tag): tag is string => typeof tag === "string");
  if (typeof raw !== "string" || raw.trim() === "") return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed.filter((tag): tag is string => typeof tag === "string");
  } catch {
    // fall through to comma-separated parsing
  }
  return raw.split(",").map((tag) => tag.trim()).filter((tag) => tag.length > 0);
};

const parseBooleanField = (raw: unknown): unknown =>
  typeof raw === "string" ? raw === "true" : raw;

const buildMetadataBody = (raw: Record<string, unknown>): Record<string, unknown> => ({
  name: raw.name,
  ...(typeof raw.titleUid === "string" && raw.titleUid !== "" && { titleUid: raw.titleUid }),
  tags: parseTags(raw.tags),
  ...(raw.skipPathExtraction !== undefined && {
    skipPathExtraction: parseBooleanField(raw.skipPathExtraction),
  }),
});

export class AssetController {
  constructor(private readonly _service: AssetService) {}

  upload = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = assetMetadataSchema.parse(buildMetadataBody(req.body as Record<string, unknown>));
      const file = req.file
        ? { buffer: req.file.buffer, originalName: req.file.originalname }
        : undefined;
      const asset = await this._service.upload(user.companyUid, user, dto, file);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.ASSET,
        entityType: "Asset",
        entityUid: asset.uid,
        after: { name: asset.name, titleUid: asset.titleUid, currentVersionNo: asset.currentVersionNo },
      });
      res.status(201).json({ ok: true, data: asset });
    } catch (error) {
      next(error);
    }
  };

  addVersion = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const { skipPathExtraction } = assetVersionUploadSchema.parse({
        ...(body.skipPathExtraction !== undefined && {
          skipPathExtraction: parseBooleanField(body.skipPathExtraction),
        }),
      });
      const file = req.file
        ? { buffer: req.file.buffer, originalName: req.file.originalname }
        : undefined;
      const version = await this._service.addVersion(
        user.companyUid,
        user,
        uid,
        file,
        skipPathExtraction,
      );

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.ASSET,
        entityType: "AssetVersion",
        entityUid: version.uid,
        after: { assetUid: uid, versionNo: version.versionNo, bytes: version.bytes },
      });
      res.status(201).json({ ok: true, data: version });
    } catch (error) {
      next(error);
    }
  };

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = assetListQuerySchema.parse(req.query);
      res.status(200).json({ ok: true, data: await this._service.list(user.companyUid, user, query) });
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

  listVersions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      res.status(200).json({ ok: true, data: await this._service.listVersions(user.companyUid, user, uid) });
    } catch (error) {
      next(error);
    }
  };

  proxy = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid, no } = assetVersionParamSchema.parse(req.params);
      const { filePath, contentType } = await this._service.readVersionFile(
        user.companyUid,
        user,
        uid,
        no,
        "proxy",
      );
      res.setHeader("Content-Type", contentType);
      res.status(200).sendFile(filePath, (err) => {
        if (err && !res.headersSent) next(err);
      });
    } catch (error) {
      next(error);
    }
  };

  original = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid, no } = assetVersionParamSchema.parse(req.params);
      const { filePath, contentType } = await this._service.readVersionFile(
        user.companyUid,
        user,
        uid,
        no,
        "original",
      );
      res.setHeader("Content-Type", contentType);
      res.status(200).sendFile(filePath, (err) => {
        if (err && !res.headersSent) next(err);
      });
    } catch (error) {
      next(error);
    }
  };

  listPlacements = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      res.status(200).json({ ok: true, data: await this._service.listPlacements(user.companyUid, user, uid) });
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
        module: LogModule.ASSET,
        entityType: "Asset",
        entityUid: uid,
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}
