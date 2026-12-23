import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { WorkspaceController } from "./workspace.controller";
import { WorkspaceService } from "./workspace.service";

const controller = new WorkspaceController(new WorkspaceService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/tree", controller.getTree);
router.get("/documents", controller.listDocuments);
router.get("/editions/:uid", controller.getEdition);

export default router;
