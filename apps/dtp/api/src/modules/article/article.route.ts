import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { ArticleService } from "./article.service";
import { ArticleController } from "./article.controller";

const controller = new ArticleController(new ArticleService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:uid", controller.getByUid);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);
router.post("/:uid/place", controller.place);
router.get("/:uid/placements", controller.listPlacements);

export const articlePlacementRouter = Router();
articlePlacementRouter.use(authenticate, requireCompanyScope);
articlePlacementRouter.delete("/:uid", controller.removePlacement);

export default router;
