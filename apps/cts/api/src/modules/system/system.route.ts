import { Router } from "express";
import companyRouter from "./company/company.route";
import deptRouter from "./dept/dept.route";
import userRouter from "./user/user.route";
import printerDriverRouter from "./printer-driver/printer-driver.route";
import { systemMediaListRouter, systemMediaItemRouter } from "./media/media.route";
import { validateSystemCompanyScope, validateSystemMediaScope } from "./system.middleware";

const router = Router();

// Company CRUD (no scope middleware — system admin can access any company)
router.use("/company", companyRouter);

// Printer driver management (no company scope — drivers are system-wide)
router.use("/printer-driver", printerDriverRouter);

// Company-scoped sub-resources: companyUid from URL param
// validateSystemCompanyScope resolves :companyUid → req.scopeCompany
router.use("/company/:companyUid/dept", validateSystemCompanyScope, deptRouter);
router.use("/company/:companyUid/user", validateSystemCompanyScope, userRouter);
router.use("/company/:companyUid/media", validateSystemCompanyScope, systemMediaListRouter);

// Media-scoped: :mediaUid validated + scope-checked by middleware
router.use("/company/:companyUid/media/:mediaUid", validateSystemCompanyScope, validateSystemMediaScope, systemMediaItemRouter);

export default router;