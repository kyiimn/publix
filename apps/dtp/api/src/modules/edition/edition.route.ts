import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { EditionService } from "./edition.service";
import { EditionController } from "./edition.controller";

const controller = new EditionController(new EditionService());
const router = Router();

router.use(authenticate, requireCompanyScope);
router.get("/", controller.list);
router.post("/initialize", controller.initialize);
router.post("/", controller.create);
router.get("/:uid", controller.getByUid);
router.patch("/:uid", controller.update);
router.patch("/:uid/status", controller.changeStatus);
router.post("/:uid/fork", controller.fork);
router.delete("/:uid", controller.delete);

export default router;
