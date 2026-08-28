import { Router } from "express";
import { PrinterDriverService } from "./printer-driver.service";
import { PrinterDriverController } from "./printer-driver.controller";

const service = new PrinterDriverService();
const controller = new PrinterDriverController(service);

const router = Router();

router.get("/", controller.getAll);
router.get("/manufacturers", controller.getManufacturers);
router.post("/sync", controller.sync);
router.patch("/:driver", controller.update);
router.get("/:driver", controller.getByUid);

export default router;