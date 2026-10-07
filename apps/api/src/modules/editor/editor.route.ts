import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { requireEditor } from "./editor.middleware";
import pageLayoutRouter from "./page-layout/page-layout.route";
import pagePatternRouter from "./page-pattern/page-pattern.route";
import editorAiRouter from "./ai/editor-ai.route";

const router = Router();
router.use(authenticate);
router.use(requireEditor);
router.use(requireCompanyScope);

router.use("/page-layout", pageLayoutRouter);
router.use("/page-pattern", pagePatternRouter);
router.use("/ai", editorAiRouter);

export default router;