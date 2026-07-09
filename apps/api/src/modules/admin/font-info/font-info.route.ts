import { Router } from "express";
import multer from "multer";
import { FontInfoService } from "./font-info.service";
import { FontInfoController } from "./font-info.controller";

const service = new FontInfoService();
const controller = new FontInfoController(service);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", upload.single("file"), controller.create);
router.patch("/:uid", upload.single("file"), controller.update);
router.delete("/:uid", controller.delete);

export default router;