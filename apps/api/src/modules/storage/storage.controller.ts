import { Request, Response, NextFunction } from "express";
import { uidParamSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";
import { HttpError } from "@/lib/http-error";
import { storage } from "@/modules/storage";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";
import { prisma } from "@/lib/db";

type FileResolver = (
  companyUid: string,
  uid: string,
  variant?: string,
) => Promise<{ buffer: Buffer; mimeType: string; fileName: string }>;

export class StorageController {
  private readonly _resolvers: Record<string, FileResolver>;
  private readonly _validTypes: Set<string>;

  constructor(fontInfoService: FontInfoService) {
    this._resolvers = {
      font: (companyUid, uid) => fontInfoService.getFile(companyUid, uid),
      template: (companyUid, uid) => this._getTemplateFile(companyUid, uid),
      image: (companyUid, uid, variant) => this._getImageFile(companyUid, uid, variant),
      ad: (companyUid, uid, variant) => this._getAdFile(companyUid, uid, variant),
    };
    this._validTypes = new Set(Object.keys(this._resolvers));
  }

  private _getTemplateFile = async (
    companyUid: string,
    uid: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const relativePath = `template/${companyUid}/${uid}.json`;
    const buffer = await storage.read(relativePath);
    return { buffer, mimeType: "application/json", fileName: `${uid}.json` };
  };

  private _getImageFile = async (
    companyUid: string,
    uid: string,
    variant?: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const image = await prisma.image.findUnique({
      where: { uid },
      select: { extension: true, createdAt: true, version: true, media: { select: { companyUid: true } } },
    });
    if (!image || image.media.companyUid !== companyUid) {
      throw new HttpError(404, "Image not found", "NOT_FOUND");
    }
    const d = image.createdAt;
    const pad = (n: number) => String(n).padStart(2, "0");
    const datePart = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    const ver = image.version;

    let relativePath: string;
    let fileName: string;
    let mimeType: string;

    if (variant === "work") {
      relativePath = `image/${companyUid}/${datePart}/${uid}.work.${ver}.png`;
      fileName = `${uid}.work.${ver}.png`;
      mimeType = "image/png";
    } else if (variant === "thumb") {
      relativePath = `image/${companyUid}/${datePart}/${uid}.thumb.${ver}.png`;
      fileName = `${uid}.thumb.${ver}.png`;
      mimeType = "image/png";
    } else {
      relativePath = `image/${companyUid}/${datePart}/${uid}.${ver}.${image.extension}`;
      fileName = `${uid}.${ver}.${image.extension}`;
      mimeType = this._getMimeType(image.extension);
    }

    const buffer = await storage.read(relativePath);
    return { buffer, mimeType, fileName };
  };

  private _getAdFile = async (
    companyUid: string,
    uid: string,
    variant?: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const ad = await prisma.ad.findUnique({
      where: { uid },
      select: { extension: true, createdAt: true, version: true, media: { select: { companyUid: true } } },
    });
    if (!ad || ad.media.companyUid !== companyUid) {
      throw new HttpError(404, "Ad not found", "NOT_FOUND");
    }
    const d = ad.createdAt;
    const pad = (n: number) => String(n).padStart(2, "0");
    const datePart = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    const ver = ad.version;

    let relativePath: string;
    let fileName: string;
    let mimeType: string;

    if (variant === "work") {
      relativePath = `image/${companyUid}/${datePart}/${uid}.work.${ver}.png`;
      fileName = `${uid}.work.${ver}.png`;
      mimeType = "image/png";
    } else if (variant === "thumb") {
      relativePath = `image/${companyUid}/${datePart}/${uid}.thumb.${ver}.png`;
      fileName = `${uid}.thumb.${ver}.png`;
      mimeType = "image/png";
    } else {
      relativePath = `image/${companyUid}/${datePart}/${uid}.${ver}.${ad.extension}`;
      fileName = `${uid}.${ver}.${ad.extension}`;
      mimeType = this._getMimeType(ad.extension);
    }

    const buffer = await storage.read(relativePath);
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

      if (!this._validTypes.has(type)) {
        throw new HttpError(400, `Unsupported storage type: ${type}`, "INVALID_STORAGE_TYPE");
      }

      const { uid } = uidParamSchema.parse({ uid: uidRaw });
      const resolver = this._resolvers[type]!;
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