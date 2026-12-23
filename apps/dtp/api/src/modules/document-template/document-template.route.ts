import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { DocumentTemplateService } from "./document-template.service";
import { DocumentTemplateController } from "./document-template.controller";

const controller = new DocumentTemplateController(new DocumentTemplateService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:uid", controller.getByUid);
router.get("/:uid/content", controller.getContent);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);
router.put("/:uid/content", controller.replaceContent);
router.post("/:uid/lock", controller.lock);
router.post("/:uid/lock/heartbeat", controller.heartbeat);
router.delete("/:uid/lock", controller.unlock);

export default router;
