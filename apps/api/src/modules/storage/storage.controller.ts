import { Request, Response, NextFunction } from "express";
import { uidParamSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";
import { HttpError } from "@/lib/http-error";
import { storage } from "@/modules/storage";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";

type FileResolver = (
  companyUid: string,
  uid: string,
) => Promise<{ buffer: Buffer; mimeType: string; fileName: string }>;

export class StorageController {
  private readonly _resolvers: Record<string, FileResolver>;
  private readonly _validTypes: Set<string>;

  constructor(fontInfoService: FontInfoService) {
    this._resolvers = {
      font: (companyUid, uid) => fontInfoService.getFile(companyUid, uid),
      template: (companyUid, uid) => this._getTemplateFile(companyUid, uid),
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
      const { buffer, mimeType, fileName } = await resolver(companyUid, uid);

      res.setHeader("Content-Type", mimeType);
      res.setHeader("Content-Disposition", `inline; filename="${fileName}"`);
      res.setHeader("Cache-Control", "no-store");
      res.status(200).send(buffer);
    } catch (error) {
      next(error);
    }
  };
}