import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { EditionCompositionService } from "./edition-composition.service";
import { EditionCompositionController } from "./edition-composition.controller";

const controller = new EditionCompositionController(new EditionCompositionService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:uid", controller.getByUid);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);
router.put("/:uid/items", controller.replaceItems);

export default router;
