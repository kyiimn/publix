import { Router } from "express";
import multer from "multer";
import { FontService } from "./font.service";
import { FontController } from "./font.controller";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
});
const controller = new FontController(new FontService());
const router = Router({ mergeParams: true });

router.post("/upload", upload.single("file"), controller.upload);
router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", upload.single("file"), controller.upload);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;
