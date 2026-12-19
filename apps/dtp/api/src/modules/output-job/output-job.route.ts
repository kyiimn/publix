import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { OutputJobService } from "./output-job.service";
import { OutputJobController } from "./output-job.controller";

const controller = new OutputJobController(new OutputJobService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.list);
router.get("/:uid/download", controller.download);
router.get("/:uid", controller.getByUid);
router.post("/:uid/cancel", controller.cancel);

export default router;
