import { Request, Response, NextFunction } from "express";
import { uidParamSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";
import { HttpError } from "@/lib/http-error";
import { storage, buildStoragePath, buildStorageDir, STORAGE_TYPES } from "@/modules/storage";
import type { StorageType } from "@/modules/storage";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";
import { prisma } from "@/lib/db";

type FileResolver = (
  companyUid: string,
  uid: string,
  variant?: string,
) => Promise<{ buffer: Buffer; mimeType: string; fileName: string }>;

export class StorageController {
  private readonly _resolvers: Record<StorageType, FileResolver>;

  constructor(fontInfoService: FontInfoService) {
    this._resolvers = {
      font: (companyUid, uid) => fontInfoService.getFile(companyUid, uid),
      template: (companyUid, uid) => this._getJsonFile("template", companyUid, uid),
      header: (companyUid, uid) => this._getJsonFile("header", companyUid, uid),
      image: (companyUid, uid, variant) => this._getDatedFile("image", companyUid, uid, variant),
      ad: (companyUid, uid, variant) => this._getDatedFile("ad", companyUid, uid, variant),
    };
  }

  private _getJsonFile = async (
    type: StorageType,
    companyUid: string,
    uid: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const relativePath = buildStoragePath(type, companyUid, uid, "json");
    const buffer = await storage.read(relativePath);
    return { buffer, mimeType: "application/json", fileName: `${uid}.json` };
  };

  private _getDatedFile = async (
    type: StorageType,
    companyUid: string,
    uid: string,
    variant?: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const entity = type === "image"
      ? await prisma.image.findUnique({
          where: { uid },
          select: { extension: true, createdAt: true, version: true, media: { select: { companyUid: true } } },
        })
      : await prisma.ad.findUnique({
          where: { uid },
          select: { extension: true, createdAt: true, version: true, media: { select: { companyUid: true } } },
        });

    const label = type === "image" ? "Image" : "Ad";
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, `${label} not found`, "NOT_FOUND");
    }

    const dir = buildStorageDir(type, companyUid, entity.createdAt);
    const ver = entity.version;
    const ext = entity.extension;

    let fileName: string;
    let mimeType: string;
    if (variant === "work") {
      fileName = `${uid}.work.${ver}.png`;
      mimeType = "image/png";
    } else if (variant === "thumb") {
      fileName = `${uid}.thumb.${ver}.png`;
      mimeType = "image/png";
    } else {
      fileName = `${uid}.${ver}.${ext}`;
      mimeType = this._getMimeType(ext);
    }

    const buffer = await storage.read(`${dir}/${fileName}`);
    return { buffer, mimeType, fileName };
  };

  private _getMimeType = (extension: string): string => {
    const map: Record<string, string> = {
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      svg: "image/svg+xml",
      eps: "application/postscript",
      pdf: "application/pdf",
      ai: "application/pdf",
    };
    return map[extension.toLowerCase()] ?? "application/octet-stream";
  };

  /**
   * GET /:type/:uid
   *
   * Serves a stored file. The `type` segment determines which resolver
   * looks up the file metadata, and `companyUid` always comes from the
   * authenticated user's JWT — callers cannot access files owned by
   * another company.
   */
  getFile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const type = req.params.type as string;
      const uidRaw = req.params.uid as string;

      if (!STORAGE_TYPES.has(type as StorageType)) {
        throw new HttpError(400, `Unsupported storage type: ${type}`, "INVALID_STORAGE_TYPE");
      }

      const { uid } = uidParamSchema.parse({ uid: uidRaw });
      const resolver = this._resolvers[type as StorageType];
      const variant = req.query.variant as string | undefined;
      const { buffer, mimeType, fileName } = await resolver(companyUid, uid, variant);

      res.setHeader("Content-Type", mimeType);
      res.setHeader("Content-Disposition", `inline; filename="${fileName}"`);
      res.setHeader("Cache-Control", "no-store");
      res.status(200).send(buffer);
    } catch (error) {
      next(error);
    }
  };
}