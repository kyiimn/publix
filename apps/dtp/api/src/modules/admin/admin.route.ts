import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope, requireDtpAdmin } from "./admin.middleware";
import companyRouter from "./company/company.route";
import deptRouter from "./dept/dept.route";
import userRouter from "./user/user.route";
import roleAssignmentRouter from "./role-assignment/role-assignment.route";
import resourceRouter from "./resource/resource.route";

const router = Router();
router.use(authenticate);
router.use(requireDtpAdmin);

router.use("/company", requireCompanyScope, companyRouter);
router.use("/depts", requireCompanyScope, deptRouter);
router.use("/users", requireCompanyScope, userRouter);
router.use("/role-assignments", requireCompanyScope, roleAssignmentRouter);
router.use(requireCompanyScope, resourceRouter);
export default router;
