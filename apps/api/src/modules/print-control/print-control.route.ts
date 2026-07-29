import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requirePrintControl, requireCompanyScope } from "./print-control.middleware";
import { PrintControlService } from "./print-control.service";
import { PrintControlController } from "./print-control.controller";

const printControlService = new PrintControlService();
const printControlController = new PrintControlController(printControlService);

const router = Router();
router.use(authenticate);
router.use(requirePrintControl);
router.use(requireCompanyScope);

router.get("/page-layout", printControlController.getList);
router.get("/preview", printControlController.getPreview);
router.post("/assign-output", printControlController.assignOutput);

export default router;