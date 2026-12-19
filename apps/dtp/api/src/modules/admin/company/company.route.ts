import { Router } from "express";
import { AdminCompanyService } from "./company.service";
import { AdminCompanyController } from "./company.controller";

const controller = new AdminCompanyController(new AdminCompanyService());
const router = Router({ mergeParams: true });

router.get("/", controller.get);
router.patch("/", controller.update);
router.get("/limits", controller.getLimits);
router.patch("/limits", controller.updateLimits);

export default router;
