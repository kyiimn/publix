import { Router } from "express";
import { PageHeaderService } from "../../admin/page-header/page-header.service";
import { PageHeaderController } from "./page-header.controller";

const service = new PageHeaderService();
const controller = new PageHeaderController(service);

const router = Router({ mergeParams: true });

router.get("/", controller.getAll);
router.get("/:uid", controller.getByUid);
router.post("/", controller.create);
router.patch("/:uid", controller.update);
router.delete("/:uid", controller.delete);

export default router;