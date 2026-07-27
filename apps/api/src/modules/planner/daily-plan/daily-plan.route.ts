import { Router } from "express";
import { DailyPlanService } from "./daily-plan.service";
import { DailyPlanController } from "./daily-plan.controller";

const service = new DailyPlanService();
const controller = new DailyPlanController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;