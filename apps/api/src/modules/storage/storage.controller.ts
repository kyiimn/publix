import { Request, Response, NextFunction } from "express";
import { join } from "node:path";
import { uidParamSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";
import { HttpError } from "@/lib/http-error";
import { buildStoragePath, buildStorageDir, STORAGE_TYPES } from "@paper-gen/storage";
import type { StorageType } from "@paper-gen/storage";
import { storage } from "@/lib/storage";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";
import { prisma } from "@paper-gen/db";
import { loadHeaderDocument, loadTemplateDocument } from "@/modules/editor/page-layout/layout-doc-loader";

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
      template: (companyUid, uid) => this._getRebuiltDoc("template", companyUid, uid),
      header: (companyUid, uid) => this._getRebuiltDoc("header", companyUid, uid),
      layout: (companyUid, uid) => this._getLayoutFile(companyUid, uid),
      "ad-layout": (companyUid, uid) => this._getAdLayoutFile(companyUid, uid),
      "print-control": (companyUid, uid) => this._getPrintControlFile(companyUid, uid),
      image: (companyUid, uid, variant) => this._getDatedFile("image", companyUid, uid, variant),
      ad: (companyUid, uid, variant) => this._getDatedFile("ad", companyUid, uid, variant),
      pattern: (companyUid, uid) => this._getPatternFile(companyUid, uid),
      output: () => this._notImplemented("output"),
      "press-pdf": () => this._notImplemented("press-pdf"),
      "proof-print": (companyUid, uid) => this._getProofPrintFile(companyUid, uid),
    };
  }

  private _getRebuiltDoc = async (
    type: "header" | "template",
    companyUid: string,
    uid: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const doc = type === "header"
      ? await loadHeaderDocument(companyUid, uid)
      : await loadTemplateDocument(companyUid, uid);
    const buffer = Buffer.from(JSON.stringify(doc), "utf-8");
    return { buffer, mimeType: "application/json", fileName: `${uid}.json` };
  };

  /**
   * Resolve a versioned, date-partitioned layout JSON file.
   *
   * Looks up the PageLayout record to obtain `version` and the Publish
   * `pubDate` (used for the date partition), verifies company scope via
   * PagePlan → Media, then reads
   * `layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json`.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayout uid
   * @returns File buffer, MIME type, and download filename
   * @throws HttpError 404 if the PageLayout is not found or out of scope
   */
  private _getLayoutFile = async (
    companyUid: string,
    uid: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const entity = await prisma.pageLayout.findUnique({
      where: { uid },
      select: {
        version: true,
        plan: {
          select: {
            publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
          },
        },
      },
    });

    if (!entity || entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "Layout not found", "NOT_FOUND");
    }

    const dir = buildStorageDir("layout", companyUid, { pubDate: entity.plan.publish.pubDate });
    const fileName = `${uid}.${entity.version}.json`;
    const buffer = await storage.read(join(dir, fileName));
    return { buffer, mimeType: "application/json", fileName };
  };

  /**
   * Resolve a date-partitioned ad-layout JSON file.
   *
   * Looks up the PageLayoutAd record to obtain the Publish pubDate
   * (for date partition), verifies company scope via PagePlan → Media,
   * then reads `ad-layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayoutAd uid
   * @returns File buffer, MIME type, and download filename
   * @throws HttpError 404 if the PageLayoutAd is not found or out of scope
   */
  private _getAdLayoutFile = async (
    companyUid: string,
    uid: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const entity = await prisma.pageLayoutAd.findUnique({
      where: { uid },
      select: {
        plan: {
          select: {
            publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
          },
        },
      },
    });

    if (!entity || entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "Ad layout not found", "NOT_FOUND");
    }

    const dir = buildStorageDir("ad-layout", companyUid, { pubDate: entity.plan.publish.pubDate });
    const fileName = `${uid}.json`;
    const buffer = await storage.read(join(dir, fileName));
    return { buffer, mimeType: "application/json", fileName };
  };

  /**
   * Resolve a versioned, date-partitioned print-control JSON file.
   *
   * Looks up the PrintControl record to obtain `version` and the Publish
   * `pubDate` (used for the date partition), verifies company scope via
   * Publish → Media, then reads
   * `print-control/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json`.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PrintControl uid
   * @returns File buffer, MIME type, and download filename
   * @throws HttpError 404 if the PrintControl is not found or out of scope
   */
  private _getPrintControlFile = async (
    companyUid: string,
    uid: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const entity = await prisma.printControl.findUnique({
      where: { uid },
      select: {
        version: true,
        publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
      },
    });

    if (!entity || entity.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "Print control not found", "NOT_FOUND");
    }

    const dir = buildStorageDir("print-control", companyUid, { pubDate: entity.publish.pubDate });
    const fileName = `${uid}.${entity.version}.json`;
    const buffer = await storage.read(join(dir, fileName));
    return { buffer, mimeType: "application/json", fileName };
  };

  /**
   * Resolve a date-partitioned proof-print snapshot JSON file.
   *
   * Looks up the ProofPrintControl record to obtain the `mediaUid` scope and
   * `createdAt` (used for the date partition), verifies company scope via
   * `media.companyUid`, then reads
   * `proof-print/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - ProofPrintControl uid
   * @returns File buffer, MIME type, and download filename
   * @throws HttpError 404 if the ProofPrintControl is not found or out of scope
   */
  private _getProofPrintFile = async (
    companyUid: string,
    uid: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const entity = await prisma.proofPrintControl.findUnique({
      where: { uid },
      select: {
        createdAt: true,
        media: { select: { companyUid: true } },
      },
    });

    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "Proof print control not found", "NOT_FOUND");
    }

    const relativePath = buildStoragePath("proof-print", companyUid, uid, "json", {
      createdAt: entity.createdAt,
    });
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

    const dir = buildStorageDir(type, companyUid, { createdAt: entity.createdAt });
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
   * Resolve a date-partitioned pattern JSON file.
   *
   * Looks up the PagePattern record to obtain `createdAt` (for the date
   * partition), verifies company scope via Media, then reads
   * `pattern/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PagePattern uid
   * @returns File buffer, MIME type, and download filename
   * @throws HttpError 404 if the PagePattern is not found or out of scope
   */
  private _getPatternFile = async (
    companyUid: string,
    uid: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    const entity = await prisma.pagePattern.findUnique({
      where: { uid },
      select: { createdAt: true, media: { select: { companyUid: true } } },
    });

    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "Pattern not found", "NOT_FOUND");
    }

    const relativePath = buildStoragePath("pattern", companyUid, uid, "json", { createdAt: entity.createdAt });
    const buffer = await storage.read(relativePath);
    return { buffer, mimeType: "application/json", fileName: `${uid}.json` };
  };

  /**
   * Placeholder resolver for storage types that are not served via this endpoint.
   *
   * @param type - Storage type key
   * @throws HttpError 501 always — these types are written by other modules
   */
  private _notImplemented = async (
    type: StorageType,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> => {
    throw new HttpError(501, `Storage type "${type}" is not served via this endpoint`, "NOT_IMPLEMENTED");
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
      // 특정 UID에 대한 폰트 데이터는 절대 변경되지 않으므로 불변 캐시 헤더를 설정한다.
      // `private`은 인증 기반 콘텐츠이므로 공유 프록시 캐시를 방지하고 브라우저 전용으로 캐시한다.
      // `max-age=31536000`(1년), `immutable`로 재검증 요청을 억제한다.
      if (type === "font") {
        res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
      } else {
        res.setHeader("Cache-Control", "no-store");
      }
      res.status(200).send(buffer);
    } catch (error) {
      if (error instanceof HttpError) {
        next(error);
      } else {
        next(new HttpError(500, error instanceof Error ? error.message : "Unknown error", "INTERNAL_ERROR"));
      }
    }
  };
}