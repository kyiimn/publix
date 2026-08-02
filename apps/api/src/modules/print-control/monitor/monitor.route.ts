import { Router } from "express";
import { MonitorService } from "./monitor.service";
import { MonitorController } from "./monitor.controller";

const service = new MonitorService();
const controller = new MonitorController(service);

const router = Router({ mergeParams: true });

router.get("/page-layout", controller.getList);
router.get("/preview", controller.getPreview);

export default router;