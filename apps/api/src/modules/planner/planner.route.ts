import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope, requirePlanner } from "./planner.middleware";
import colorInfoRouter from "./color-info/color-info.route";
import holidayRouter from "./holiday/holiday.route";
import pageRouter from "./page/page.route";
import pageHeaderRouter from "./page-header/page-header.route";
import pageTemplateRouter from "./page-template/page-template.route";
import weekPlanRouter from "./week-plan/week-plan.route";
import dailyPlanRouter from "./daily-plan/daily-plan.route";
import publishRouter from "./publish/publish.route";

const router = Router();
router.use(authenticate);
router.use(requirePlanner);

// Company-scoped: companyUid from JWT (req.user.companyUid)
router.use("/color-info", requireCompanyScope, colorInfoRouter);
router.use("/holiday", requireCompanyScope, holidayRouter);
router.use("/page", requireCompanyScope, pageRouter);
router.use("/page-header", requireCompanyScope, pageHeaderRouter);
router.use("/page-template", requireCompanyScope, pageTemplateRouter);
router.use("/week-plan", requireCompanyScope, weekPlanRouter);
router.use("/daily-plan", requireCompanyScope, dailyPlanRouter);
router.use("/publish", requireCompanyScope, publishRouter);

export default router;