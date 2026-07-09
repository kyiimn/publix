import { Router } from "express";
import multer from "multer";
import { FontInfoService } from "./font-info.service";
import { FontInfoController } from "./font-info.controller";

const service = new FontInfoService();
const controller = new FontInfoController(service);

/**
 * Multer configuration for font file uploads.
 * Uses memory storage so the file buffer is available in req.file.buffer
 * for immediate persistence via the storage module.
 *
 * @example
 * // Single font file upload (max 50 MB — font files can be large)
 * upload.single("file")
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB
});

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.get("/:uid/download", controller.download);
router.post("/", upload.single("file"), controller.create);
router.patch("/:uid", upload.single("file"), controller.update);
router.delete("/:uid", controller.delete);

export default router;