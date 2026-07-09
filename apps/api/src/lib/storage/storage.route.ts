import { Router, Request, Response, NextFunction } from "express";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";
import { uidParamSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";
import { HttpError } from "@/lib/http-error";

const fontInfoService = new FontInfoService();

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

const RESOLVERS: Record<string, FileResolver> = {
  font: (companyUid, uid) => fontInfoService.getFile(companyUid, uid),
};

const VALID_TYPES = new Set(Object.keys(RESOLVERS));

const router = Router({ mergeParams: true });

/**
 * GET /storage/:type/:uid
 *
 * Serves a stored file. The `type` segment determines which resolver
 * looks up the file metadata, and `companyUid` always comes from the
 * authenticated user's JWT — callers cannot access files owned by
 * another company.
 *
 * @example
 * GET /storage/font/abc123  →  returns the font file for uid "abc123"
 */
router.get(
  "/:type/:uid",
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const type = req.params.type as string;
      const uidRaw = req.params.uid as string;

      if (!VALID_TYPES.has(type)) {
        throw new HttpError(400, `Unsupported storage type: ${type}`, "INVALID_STORAGE_TYPE");
      }

      const { uid } = uidParamSchema.parse({ uid: uidRaw });
      const resolver = RESOLVERS[type]!;
      const { buffer, mimeType, fileName } = await resolver(companyUid, uid);

      res.setHeader("Content-Type", mimeType);
      res.setHeader("Content-Disposition", `inline; filename="${fileName}"`);
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.status(200).send(buffer);
    } catch (error) {
      next(error);
    }
  },
);

export default router;