import { Router } from "express";
import multer from "multer";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { AssetService } from "./asset.service";
import { AssetController } from "./asset.controller";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
});
const controller = new AssetController(new AssetService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.list);
router.post("/", upload.single("file"), controller.upload);
router.get("/:uid", controller.getByUid);
router.delete("/:uid", controller.delete);
router.get("/:uid/versions", controller.listVersions);
router.post("/:uid/versions", upload.single("file"), controller.addVersion);
router.get("/:uid/versions/:no/proxy", controller.proxy);
router.get("/:uid/versions/:no/original", controller.original);
router.get("/:uid/placements", controller.listPlacements);

export default router;
