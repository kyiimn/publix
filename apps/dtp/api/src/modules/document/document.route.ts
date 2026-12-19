import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { DocumentService } from "./document.service";
import { DocumentController } from "./document.controller";

const controller = new DocumentController(new DocumentService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:uid", controller.getByUid);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);
router.get("/:uid/content", controller.getContent);
router.put("/:uid/content", controller.putContent);
router.post("/:uid/lock", controller.lock);
router.post("/:uid/lock/heartbeat", controller.heartbeat);
router.delete("/:uid/lock", controller.unlock);
router.post("/:uid/export-pdf", controller.exportPdf);

export default router;
