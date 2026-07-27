import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope, requireAdEditor } from "./ad-editor.middleware";
import adLayoutRouter from "./ad-layout/ad-layout.route";

const router = Router();
router.use(authenticate);
router.use(requireAdEditor);
router.use(requireCompanyScope);

router.use("/ad-layout", adLayoutRouter);

export default router;