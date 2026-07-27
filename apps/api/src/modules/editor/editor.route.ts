import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope, requireEditor } from "./editor.middleware";
import pageLayoutRouter from "./page-layout/page-layout.route";

const router = Router();
router.use(authenticate);
router.use(requireEditor);
router.use(requireCompanyScope);

router.use("/page-layout", pageLayoutRouter);

export default router;