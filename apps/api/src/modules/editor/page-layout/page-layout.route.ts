import { Router } from "express";
import { PageLayoutService } from "./page-layout.service";
import { PageLayoutController } from "./page-layout.controller";

const service = new PageLayoutService();
const controller = new PageLayoutController(service);

const router = Router({ mergeParams: true });

router.post("/", controller.create);
router.post("/new", controller.createNewPage);
router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/:uid/open", controller.open);
router.put("/:uid/save", controller.save);
router.put("/:uid/press", controller.press);
router.put("/:uid/unpress", controller.unpress);
router.post("/:uid/close", controller.close);
router.post("/:uid/unlock", controller.unlock);
router.post("/:uid/copy", controller.copyToEdition);
router.post("/:uid/proof", controller.proof);

export default router;