import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { requirePrintControl } from "./print-control.middleware";
import senderRouter from "./sender/sender.route";
import monitorRouter from "./monitor/monitor.route";

const router = Router();
router.use(authenticate);
router.use(requireCompanyScope);

const senderProtectedRouter = Router();
senderProtectedRouter.use(requirePrintControl);
senderProtectedRouter.use("/sender", senderRouter);

router.use(senderProtectedRouter);
router.use("/monitor", monitorRouter);

export default router;