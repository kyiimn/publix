import { Router } from "express";
import { WeekPlanService } from "./week-plan.service";
import { WeekPlanController } from "./week-plan.controller";

const service = new WeekPlanService();
const controller = new WeekPlanController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.post("/copy", controller.copyToDay);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;