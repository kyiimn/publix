import { Router } from "express";
import { WizardService } from "./wizard.service";
import { WizardController } from "./wizard.controller";

const service = new WizardService();
const controller = new WizardController(service);

const router = Router();

router.get("/state", controller.getState);
router.put("/state", controller.upsertState);
router.delete("/state", controller.deleteState);
router.get("/progress", controller.getProgress);

export default router;