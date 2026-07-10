import { Router } from "express";
import { HolidayService } from "../../admin/holiday/holiday.service";
import { HolidayController } from "./holiday.controller";

const service = new HolidayService();
const controller = new HolidayController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;