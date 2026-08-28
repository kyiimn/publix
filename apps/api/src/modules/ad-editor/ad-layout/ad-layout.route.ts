import { Router } from "express";
import { AdLayoutService } from "./ad-layout.service";
import { AdLayoutController } from "./ad-layout.controller";

const service = new AdLayoutService();
const controller = new AdLayoutController(service);

const router = Router({ mergeParams: true });

router.post("/", controller.create);
router.post("/batch", controller.createBatch);
router.put("/batch", controller.syncBatch);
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