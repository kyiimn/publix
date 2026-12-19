import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { TitleService } from "./title.service";
import { TitleController } from "./title.controller";

const controller = new TitleController(new TitleService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:uid", controller.getByUid);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);
router.get("/:uid/font-policy", controller.getFontPolicy);
router.put("/:uid/font-policy", controller.putFontPolicy);
router.get("/:uid/color-override", controller.getColorOverride);
router.put("/:uid/color-override", controller.putColorOverride);

export default router;
