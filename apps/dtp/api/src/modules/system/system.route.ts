import { Router } from "express";
import companyRouter from "./company/company.route";
import deptRouter from "./dept/dept.route";
import userRouter from "./user/user.route";
import { validateSystemCompanyScope } from "./system.middleware";

const router = Router();

router.use("/companies/:companyUid/depts", validateSystemCompanyScope, deptRouter);
router.use("/companies/:companyUid/users", validateSystemCompanyScope, userRouter);
router.use("/companies", companyRouter);

export default router;
