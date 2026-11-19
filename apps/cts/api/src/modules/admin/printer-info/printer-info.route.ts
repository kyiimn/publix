import { Router } from "express";
import { PrinterInfoService } from "./printer-info.service";
import { PrinterInfoController } from "./printer-info.controller";

const service = new PrinterInfoService();
const controller = new PrinterInfoController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.post("/check-connection", controller.checkConnection);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;