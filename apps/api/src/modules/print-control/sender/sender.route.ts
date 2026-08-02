import { Router } from "express";
import { SenderService } from "./sender.service";
import { SenderController } from "./sender.controller";

const service = new SenderService();
const controller = new SenderController(service);

const router = Router({ mergeParams: true });

router.get("/page-layout", controller.getList);
router.get("/preview", controller.getPreview);
router.post("/assign-output", controller.assignOutput);
router.post("/unpress-page", controller.unpressPage);
router.post("/unpress-ad", controller.unpressAd);

export default router;