import { Router } from "express";
import { PagePlanService } from "./daily-plan.service";
import { PagePlanController } from "./daily-plan.controller";

const service = new PagePlanService();
const controller = new PagePlanController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/publish-by-date", controller.getPublishByDate);
router.get("/next-pub-date", controller.getNextPubDate);
router.post("/generate-daily", controller.generateDaily);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;