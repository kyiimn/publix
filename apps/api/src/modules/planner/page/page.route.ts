import { Router } from "express";
import { PageService } from "../../admin/page/page.service";
import { PageController } from "./page.controller";

const service = new PageService();
const controller = new PageController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;