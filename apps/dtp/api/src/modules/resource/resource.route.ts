import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { ResourceService } from "./resource.service";
import { ResourceController } from "./resource.controller";

const controller = new ResourceController(new ResourceService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.get);
router.get("/output-presets", controller.listOutputPresets);
router.get("/fonts/:uid/file", controller.downloadFont);

export default router;
