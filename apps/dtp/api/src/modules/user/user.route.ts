import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { UserService } from "./user.service";
import { UserController } from "./user.controller";

const controller = new UserController(new UserService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.listOptions);

export default router;
