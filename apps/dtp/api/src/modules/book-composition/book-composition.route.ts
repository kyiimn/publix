import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { BookCompositionService } from "./book-composition.service";
import { BookCompositionController } from "./book-composition.controller";

const controller = new BookCompositionController(new BookCompositionService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:uid", controller.getByUid);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);
router.put("/:uid/items", controller.replaceItems);

export default router;
