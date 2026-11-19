import { Router } from "express";
import { PageTemplateService } from "./page-template.service";
import { PageTemplateController } from "./page-template.controller";

const service = new PageTemplateService();
const controller = new PageTemplateController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.post("/:uid/copy", controller.copy);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;