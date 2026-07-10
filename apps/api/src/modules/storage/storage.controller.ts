import { Request, Response, NextFunction } from "express";
import { uidParamSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";
import { HttpError } from "@/lib/http-error";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";

/**
 * Supported storage file types and their resolver functions.
 * Each resolver returns `{ buffer, mimeType, fileName }` for the given
 * companyUid and uid, so the generic handler can stream the response.
 *
 * @param companyUid - Company UID from the authenticated user's JWT
 * @param uid        - File record UID from the URL
 * @returns File data ready for streaming
 */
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
    };
    this._validTypes = new Set(Object.keys(this._resolvers));
  }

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
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.status(200).send(buffer);
    } catch (error) {
      next(error);
    }
  };
}