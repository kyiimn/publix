import { Router } from "express";
import { HolidayService } from "../../admin/holiday/holiday.service";
import { HolidayController } from "./holiday.controller";

const service = new HolidayService();
const controller = new HolidayController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/public-holiday-list", controller.getPublicHolidayList);
router.post("/batch/public-holiday", controller.batchCreateByPublicHoliday);
router.delete("/all", controller.deleteAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;