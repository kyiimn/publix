import { Router } from "express";
import { PageHeaderService } from "./page-header.service";
import { PageHeaderController } from "./page-header.controller";

const service = new PageHeaderService();
const controller = new PageHeaderController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.post("/:uid/copy", controller.copy);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;