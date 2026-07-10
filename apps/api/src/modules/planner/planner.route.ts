import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope, requirePlanner } from "./planner.middleware";
import holidayRouter from "./holiday/holiday.route";

const router = Router();
router.use(authenticate);
router.use(requirePlanner);

// Company-scoped: companyUid from JWT (req.user.companyUid)
router.use("/holiday", requireCompanyScope, holidayRouter);

export default router;