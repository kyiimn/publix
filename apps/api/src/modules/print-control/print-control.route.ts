import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requirePrintControl, requireCompanyScope } from "./print-control.middleware";
import senderRouter from "./sender/sender.route";
import monitorRouter from "./monitor/monitor.route";

const router = Router();
router.use(authenticate);
router.use(requirePrintControl);
router.use(requireCompanyScope);

router.use("/sender", senderRouter);
router.use("/monitor", monitorRouter);

export default router;